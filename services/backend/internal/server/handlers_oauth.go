package server

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"chainmark/backend/internal/crypto"
)

type oauthStatePayload struct {
	OrgID    string `json:"org_id"`
	UserID   string `json:"user_id"`
	Provider string `json:"provider"`
	Exp      int64  `json:"exp"`
}

func (s *Server) signOAuthState(p oauthStatePayload) string {
	b, _ := json.Marshal(p)
	data := base64.RawURLEncoding.EncodeToString(b)
	mac := hmac.New(sha256.New, s.cfg.EncryptionKey)
	mac.Write([]byte(data))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return data + "." + sig
}

func (s *Server) verifyOAuthState(token, expectedProvider string) (*oauthStatePayload, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 2 {
		return nil, fmt.Errorf("malformed state")
	}
	mac := hmac.New(sha256.New, s.cfg.EncryptionKey)
	mac.Write([]byte(parts[0]))
	expectedSig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	if !hmac.Equal([]byte(parts[1]), []byte(expectedSig)) {
		return nil, fmt.Errorf("invalid state signature")
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return nil, err
	}
	var p oauthStatePayload
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, err
	}
	if p.Provider != expectedProvider || time.Now().Unix() > p.Exp || !isValidUUID(p.OrgID) {
		return nil, fmt.Errorf("state expired or mismatched")
	}
	return &p, nil
}

func (s *Server) oauthRedirectURI(provider string) string {
	return strings.TrimRight(s.cfg.AppURL, "/") + "/api/v1/integrations/" + provider + "/oauth/callback"
}

func (s *Server) handleIntegrationOAuthStart(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	if !requireAdmin(w, ac, "connect integrations") {
		return
	}
	provider := strings.ToLower(chi.URLParam(r, "provider"))
	state := s.signOAuthState(oauthStatePayload{
		OrgID:    ac.ActiveOrgID,
		UserID:   ac.UserID,
		Provider: provider,
		Exp:      time.Now().Add(10 * time.Minute).Unix(),
	})
	redirectURI := s.oauthRedirectURI(provider)

	var authorizeURL string
	switch provider {
	case "slack":
		if !s.cfg.SlackOAuthEnabled() {
			writeError(w, http.StatusServiceUnavailable, "One-click Slack OAuth is not configured on this server yet (set SLACK_CLIENT_ID and SLACK_CLIENT_SECRET)")
			return
		}
		q := url.Values{
			"client_id":    {s.cfg.SlackClientID},
			"scope":        {"incoming-webhook,chat:write"},
			"redirect_uri": {redirectURI},
			"state":        {state},
		}
		authorizeURL = "https://slack.com/oauth/v2/authorize?" + q.Encode()
	case "jira":
		if !s.cfg.JiraOAuthEnabled() {
			writeError(w, http.StatusServiceUnavailable, "One-click Jira OAuth is not configured on this server yet (set JIRA_CLIENT_ID and JIRA_CLIENT_SECRET)")
			return
		}
		q := url.Values{
			"audience":      {"api.atlassian.com"},
			"client_id":     {s.cfg.JiraClientID},
			"scope":         {"read:jira-work write:jira-work read:jira-user"},
			"redirect_uri":  {redirectURI},
			"state":         {state},
			"response_type": {"code"},
			"prompt":        {"consent"},
		}
		authorizeURL = "https://auth.atlassian.com/authorize?" + q.Encode()
	default:
		writeError(w, http.StatusBadRequest, "unsupported OAuth provider")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{"authorize_url": authorizeURL})
}

func (s *Server) handleIntegrationOAuthCallback(w http.ResponseWriter, r *http.Request) {
	provider := strings.ToLower(chi.URLParam(r, "provider"))
	appBase := strings.TrimRight(s.cfg.AppURL, "/")
	failRedirect := func(reason string) {
		http.Redirect(w, r, appBase+"/dashboard?nav=settings&oauth_error="+url.QueryEscape(reason), http.StatusFound)
	}

	if errParam := r.URL.Query().Get("error"); errParam != "" {
		failRedirect("Authorization cancelled (" + errParam + ")")
		return
	}
	code := strings.TrimSpace(r.URL.Query().Get("code"))
	stateStr := strings.TrimSpace(r.URL.Query().Get("state"))
	if code == "" || stateStr == "" {
		failRedirect("Missing authorization code")
		return
	}
	st, err := s.verifyOAuthState(stateStr, provider)
	if err != nil {
		failRedirect("Authorization session expired; please try again")
		return
	}

	client := &http.Client{Timeout: 15 * time.Second}
	redirectURI := s.oauthRedirectURI(provider)

	switch provider {
	case "slack":
		if !s.cfg.SlackOAuthEnabled() {
			failRedirect("Slack OAuth not configured")
			return
		}
		form := url.Values{
			"client_id":     {s.cfg.SlackClientID},
			"client_secret": {s.cfg.SlackClientSecret},
			"code":          {code},
			"redirect_uri":  {redirectURI},
		}
		resp, err := client.PostForm("https://slack.com/api/oauth.v2.access", form)
		if err != nil {
			failRedirect("Could not reach Slack")
			return
		}
		defer resp.Body.Close()
		var sr struct {
			OK              bool   `json:"ok"`
			Error           string `json:"error"`
			Team            struct{ Name string `json:"name"` } `json:"team"`
			IncomingWebhook struct {
				URL     string `json:"url"`
				Channel string `json:"channel"`
			} `json:"incoming_webhook"`
		}
		if err := json.NewDecoder(resp.Body).Decode(&sr); err != nil || !sr.OK || sr.IncomingWebhook.URL == "" {
			failRedirect("Slack did not return a channel webhook (" + sr.Error + ")")
			return
		}
		encURL, err := crypto.EncryptAESGCM(s.cfg.EncryptionKey, sr.IncomingWebhook.URL)
		if err != nil {
			failRedirect("Failed to encrypt Slack credentials")
			return
		}
		cfgBytes, _ := json.Marshal(map[string]any{
			"auth_method": "oauth",
			"team_name":   sr.Team.Name,
			"channel":     sr.IncomingWebhook.Channel,
		})
		if _, err := s.pool.Exec(r.Context(), `
			INSERT INTO integration_connections (org_id, provider, config_json, credentials_enc, enabled)
			VALUES ($1, 'slack', $2, $3, TRUE)
			ON CONFLICT (org_id, provider) DO UPDATE
			SET config_json = EXCLUDED.config_json, credentials_enc = EXCLUDED.credentials_enc, enabled = TRUE, updated_at = NOW()
		`, st.OrgID, cfgBytes, encURL); err != nil {
			failRedirect("Failed to save Slack connection")
			return
		}
		http.Redirect(w, r, appBase+"/dashboard?nav=settings&connected=slack", http.StatusFound)

	case "jira":
		if !s.cfg.JiraOAuthEnabled() {
			failRedirect("Jira OAuth not configured")
			return
		}
		tokenBody, _ := json.Marshal(map[string]string{
			"grant_type":    "authorization_code",
			"client_id":     s.cfg.JiraClientID,
			"client_secret": s.cfg.JiraClientSecret,
			"code":          code,
			"redirect_uri":  redirectURI,
		})
		resp, err := client.Post("https://auth.atlassian.com/oauth/token", "application/json", bytes.NewReader(tokenBody))
		if err != nil {
			failRedirect("Could not reach Atlassian")
			return
		}
		defer resp.Body.Close()
		var tr struct {
			AccessToken  string `json:"access_token"`
			RefreshToken string `json:"refresh_token"`
			Error        string `json:"error"`
		}
		if err := json.NewDecoder(resp.Body).Decode(&tr); err != nil || tr.AccessToken == "" {
			failRedirect("Atlassian token exchange failed")
			return
		}

		// Discover Jira Cloud site
		resReq, _ := http.NewRequestWithContext(r.Context(), http.MethodGet, "https://api.atlassian.com/oauth/token/accessible-resources", nil)
		resReq.Header.Set("Authorization", "Bearer "+tr.AccessToken)
		resReq.Header.Set("Accept", "application/json")
		resResp, err := client.Do(resReq)
		if err != nil {
			failRedirect("Could not read Atlassian sites")
			return
		}
		defer resResp.Body.Close()
		var sites []struct {
			ID   string `json:"id"`
			Name string `json:"name"`
			URL  string `json:"url"`
		}
		_ = json.NewDecoder(resResp.Body).Decode(&sites)
		if len(sites) == 0 {
			failRedirect("No Jira Cloud sites found on this Atlassian account")
			return
		}
		site := sites[0]

		// Fetch Jira projects for easy dropdown selection
		var projects []map[string]string
		defaultProjectKey := ""
		projReq, _ := http.NewRequestWithContext(r.Context(), http.MethodGet, fmt.Sprintf("https://api.atlassian.com/ex/jira/%s/rest/api/3/project", site.ID), nil)
		projReq.Header.Set("Authorization", "Bearer "+tr.AccessToken)
		projReq.Header.Set("Accept", "application/json")
		if projResp, err := client.Do(projReq); err == nil {
			defer projResp.Body.Close()
			var rawProjects []struct {
				Key  string `json:"key"`
				Name string `json:"name"`
			}
			if json.NewDecoder(projResp.Body).Decode(&rawProjects) == nil {
				for _, p := range rawProjects {
					if p.Key != "" {
						if defaultProjectKey == "" {
							defaultProjectKey = p.Key
						}
						projects = append(projects, map[string]string{"key": p.Key, "name": p.Name})
					}
					if len(projects) >= 40 {
						break
					}
				}
			}
		}

		credJSON, _ := json.Marshal(map[string]string{
			"access_token":  tr.AccessToken,
			"refresh_token": tr.RefreshToken,
			"cloud_id":      site.ID,
		})
		encCreds, err := crypto.EncryptAESGCM(s.cfg.EncryptionKey, string(credJSON))
		if err != nil {
			failRedirect("Failed to encrypt Jira credentials")
			return
		}
		cfgBytes, _ := json.Marshal(map[string]any{
			"auth_method": "oauth",
			"cloud_id":    site.ID,
			"site_name":   site.Name,
			"base_url":    site.URL,
			"project_key": defaultProjectKey,
			"projects":    projects,
		})
		if _, err := s.pool.Exec(r.Context(), `
			INSERT INTO integration_connections (org_id, provider, config_json, credentials_enc, enabled)
			VALUES ($1, 'jira', $2, $3, TRUE)
			ON CONFLICT (org_id, provider) DO UPDATE
			SET config_json = EXCLUDED.config_json, credentials_enc = EXCLUDED.credentials_enc, enabled = TRUE, updated_at = NOW()
		`, st.OrgID, cfgBytes, encCreds); err != nil {
			failRedirect("Failed to save Jira connection")
			return
		}
		http.Redirect(w, r, appBase+"/dashboard?nav=settings&connected=jira", http.StatusFound)

	default:
		failRedirect("Unsupported provider")
	}
}

func (s *Server) handleDeleteIntegration(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	if !requireAdmin(w, ac, "disconnect integrations") {
		return
	}
	provider := strings.ToLower(chi.URLParam(r, "provider"))
	if _, err := s.pool.Exec(r.Context(), `DELETE FROM integration_connections WHERE org_id = $1 AND provider = $2`, ac.ActiveOrgID, provider); err != nil {
		writeServerError(w, err, "failed to disconnect integration")
		return
	}
	s.auditLog(r, "integration.disconnected", "integration", provider, nil)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleTestSlackIntegration(w http.ResponseWriter, r *http.Request) {
	ac := getAuth(r)
	if !requireAdmin(w, ac, "test Slack integration") {
		return
	}
	var credEnc string
	var cfgRaw []byte
	err := s.pool.QueryRow(r.Context(), `
		SELECT config_json, credentials_enc FROM integration_connections
		WHERE org_id = $1 AND provider = 'slack' AND enabled = TRUE
	`, ac.ActiveOrgID).Scan(&cfgRaw, &credEnc)
	if err != nil {
		writeError(w, http.StatusNotFound, "Slack is not connected for this organisation")
		return
	}
	var icfg map[string]any
	_ = json.Unmarshal(cfgRaw, &icfg)
	webhookURL, _ := icfg["webhook_url"].(string)
	if webhookURL == "" && credEnc != "" {
		webhookURL, _ = crypto.DecryptAESGCM(s.cfg.EncryptionKey, credEnc)
	}
	if webhookURL == "" {
		writeError(w, http.StatusBadRequest, "No Slack webhook URL saved")
		return
	}
	body, _ := json.Marshal(map[string]any{
		"text": "*[Chainmark]* Test alert — Slack is connected and ready to deliver vendor risk, review, and threat notifications.",
	})
	resp, err := (&http.Client{Timeout: 8 * time.Second}).Post(webhookURL, "application/json", bytes.NewReader(body))
	if err != nil {
		writeError(w, http.StatusBadGateway, "Could not reach Slack: "+err.Error())
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		writeError(w, http.StatusBadGateway, fmt.Sprintf("Slack returned HTTP %d", resp.StatusCode))
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
