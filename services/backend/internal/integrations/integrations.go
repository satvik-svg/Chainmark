package integrations

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"chainmark/backend/internal/config"
	"chainmark/backend/internal/crypto"
	"chainmark/backend/internal/scanner"
)

type EmailPayload struct {
	To      string `json:"to"`
	Subject string `json:"subject"`
	HTML    string `json:"html"`
}

func SendEmail(ctx context.Context, cfg *config.Config, p EmailPayload) error {
	if cfg.ResendAPIKey == "" {
		// Graceful log-only mode when Resend key is not configured yet
		return nil
	}
	body, _ := json.Marshal(map[string]any{
		"from":    cfg.EmailFrom,
		"to":      []string{p.To},
		"subject": p.Subject,
		"html":    p.HTML,
	})
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.resend.com/emails", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+cfg.ResendAPIKey)
	req.Header.Set("Content-Type", "application/json")
	resp, err := (&http.Client{Timeout: 8 * time.Second}).Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		raw, _ := io.ReadAll(resp.Body)
		return fmt.Errorf("resend status %d: %s", resp.StatusCode, string(raw))
	}
	return nil
}

// DispatchOrgEvent delivers notifications to Slack/Teams + HMAC-SHA256 signed Outbound Procurement Webhooks.
func DispatchOrgEvent(ctx context.Context, cfg *config.Config, pool *pgxpool.Pool, orgID, eventType string, data map[string]any) {
	payload := map[string]any{
		"event":      eventType,
		"org_id":     orgID,
		"timestamp":  time.Now().UTC().Format(time.RFC3339),
		"data":       data,
	}
	rawPayload, _ := json.Marshal(payload)

	// 1. Outbound Procurement / ERP Webhooks
	rows, err := pool.Query(ctx, `
		SELECT id, target_url, signing_secret_enc
		FROM outbound_webhooks
		WHERE org_id = $1 AND enabled = TRUE AND ($2 = ANY(events) OR '*' = ANY(events))
	`, orgID, eventType)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var wid, targetURL, secretEnc string
			if rows.Scan(&wid, &targetURL, &secretEnc) != nil {
				continue
			}
			secret, err := crypto.DecryptAESGCM(cfg.EncryptionKey, secretEnc)
			if err != nil {
				continue
			}
			var code int
			for attempt := 0; attempt < 3; attempt++ {
				if attempt > 0 {
					select {
					case <-ctx.Done():
						break
					case <-time.After(time.Duration(attempt) * 600 * time.Millisecond):
					}
				}
				ts := strconv.FormatInt(time.Now().UTC().Unix(), 10)
				sig := crypto.SignHMACSHA256(secret, ts, rawPayload)
				req, _ := http.NewRequestWithContext(ctx, http.MethodPost, targetURL, bytes.NewReader(rawPayload))
				req.Header.Set("Content-Type", "application/json")
				req.Header.Set("X-Chainmark-Event", eventType)
				req.Header.Set("X-Chainmark-Signature", fmt.Sprintf("t=%s,v1=%s", ts, sig))
				resp, err := scanner.NewSafeHTTPClient(6*time.Second, 0).Do(req)
				if err == nil {
					code = resp.StatusCode
					_ = resp.Body.Close()
					if code >= 200 && code < 500 {
						break
					}
				} else {
					code = 0
				}
			}
			_, _ = pool.Exec(ctx, `UPDATE outbound_webhooks SET last_status_code = $1, last_delivered_at = NOW() WHERE id = $2`, code, wid)
		}
	}

	// 2. Slack / MS Teams Webhook notifications
	iRows, err := pool.Query(ctx, `
		SELECT provider, config_json, credentials_enc
		FROM integration_connections
		WHERE org_id = $1 AND enabled = TRUE AND provider IN ('slack', 'teams')
	`, orgID)
	if err == nil {
		defer iRows.Close()
		for iRows.Next() {
			var provider, credEnc string
			var cfgRaw []byte
			if iRows.Scan(&provider, &cfgRaw, &credEnc) != nil {
				continue
			}
			var icfg map[string]any
			_ = json.Unmarshal(cfgRaw, &icfg)
			webhookURL, _ := icfg["webhook_url"].(string)
			if webhookURL == "" && credEnc != "" {
				webhookURL, _ = crypto.DecryptAESGCM(cfg.EncryptionKey, credEnc)
			}
			if webhookURL == "" {
				continue
			}
			summary, _ := data["summary"].(string)
			if summary == "" {
				summary = eventType
			}
			dashURL := cfg.AppURL + "/dashboard"
			msg := fmt.Sprintf("*[Chainmark]* %s — <%s|Open in Chainmark>", summary, dashURL)
			body, _ := json.Marshal(map[string]any{
				"text": msg,
				"blocks": []any{
					map[string]any{
						"type": "section",
						"text": map[string]any{
							"type": "mrkdwn",
							"text": fmt.Sprintf("*Chainmark Security Alert*\n%s", summary),
						},
					},
					map[string]any{
						"type": "actions",
						"elements": []any{
							map[string]any{
								"type": "button",
								"text": map[string]any{"type": "plain_text", "text": "Open Chainmark"},
								"url":  dashURL,
							},
						},
					},
				},
			})
			for attempt := 0; attempt < 3; attempt++ {
				if attempt > 0 {
					select {
					case <-ctx.Done():
						break
					case <-time.After(time.Duration(attempt) * 600 * time.Millisecond):
					}
				}
				req, _ := http.NewRequestWithContext(ctx, http.MethodPost, webhookURL, bytes.NewReader(body))
				req.Header.Set("Content-Type", "application/json")
				if resp, err := scanner.NewSafeHTTPClient(5*time.Second, 0).Do(req); err == nil {
					sc := resp.StatusCode
					_ = resp.Body.Close()
					if sc >= 200 && sc < 500 {
						break
					}
				}
			}
		}
	}
}

// CreateJiraIssue pushes a Remediation or Risk to Jira Cloud REST API v3 if configured.
func CreateJiraIssue(ctx context.Context, cfg *config.Config, pool *pgxpool.Pool, orgID, title, description string) (string, error) {
	var cfgRaw []byte
	var credEnc string
	err := pool.QueryRow(ctx, `
		SELECT config_json, credentials_enc FROM integration_connections
		WHERE org_id = $1 AND provider = 'jira' AND enabled = TRUE
	`, orgID).Scan(&cfgRaw, &credEnc)
	if err != nil {
		return "", fmt.Errorf("Jira integration not enabled for this organisation")
	}
	var icfg map[string]any
	_ = json.Unmarshal(cfgRaw, &icfg)
	authMethod, _ := icfg["auth_method"].(string)
	baseURL, _ := icfg["base_url"].(string)
	cloudID, _ := icfg["cloud_id"].(string)
	projectKey, _ := icfg["project_key"].(string)
	email, _ := icfg["email"].(string)
	decryptedCreds, _ := crypto.DecryptAESGCM(cfg.EncryptionKey, credEnc)
	if projectKey == "" || decryptedCreds == "" {
		return "", fmt.Errorf("Jira config incomplete (please select a project key and connect Jira)")
	}

	var issueURL, authHeader string
	if authMethod == "oauth" && cloudID != "" {
		var tok struct {
			AccessToken string `json:"access_token"`
		}
		if err := json.Unmarshal([]byte(decryptedCreds), &tok); err != nil || tok.AccessToken == "" {
			return "", fmt.Errorf("Jira OAuth token invalid; please reconnect Jira")
		}
		issueURL = fmt.Sprintf("https://api.atlassian.com/ex/jira/%s/rest/api/3/issue", cloudID)
		authHeader = "Bearer " + tok.AccessToken
	} else {
		if baseURL == "" {
			return "", fmt.Errorf("Jira config incomplete (requires base_url, project_key, email, api_token)")
		}
		issueURL = baseURL + "/rest/api/3/issue"
		authHeader = "Basic " + base64.StdEncoding.EncodeToString([]byte(email+":"+decryptedCreds))
	}

	payload := map[string]any{
		"fields": map[string]any{
			"project":   map[string]string{"key": projectKey},
			"summary":   "[Chainmark] " + title,
			"issuetype": map[string]string{"name": "Task"},
			"description": map[string]any{
				"type":    "doc",
				"version": 1,
				"content": []any{map[string]any{
					"type":    "paragraph",
					"content": []any{map[string]any{"type": "text", "text": description}},
				}},
			},
		},
	}
	b, _ := json.Marshal(payload)
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, issueURL, bytes.NewReader(b))
	req.Header.Set("Authorization", authHeader)
	req.Header.Set("Content-Type", "application/json")
	resp, err := scanner.NewSafeHTTPClient(8*time.Second, 0).Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		raw, _ := io.ReadAll(resp.Body)
		return "", fmt.Errorf("Jira API error %d: %s", resp.StatusCode, string(raw))
	}
	var out struct {
		Key string `json:"key"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&out)
	if out.Key == "" {
		return "", fmt.Errorf("Jira did not return an issue key (status %d); check your Jira credentials and project key", resp.StatusCode)
	}
	return out.Key, nil
}
