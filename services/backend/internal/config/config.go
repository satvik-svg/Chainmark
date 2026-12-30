package config

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"strings"
)

type Config struct {
	Port              string
	AppURL            string
	DatabaseURL       string
	RedisURL          string
	EncryptionKey     []byte
	SessionSecret     string
	ClamdAddr         string
	ResendAPIKey      string
	EmailFrom         string
	AnthropicAPIKey   string
	GeminiAPIKey      string
	OpenAIAPIKey      string
	R2AccountID       string
	R2AccessKeyID     string
	R2SecretAccessKey string
	R2BucketName      string
	AllowedOrigins      []string
	PlatformAdminEmails []string
	SlackClientID       string
	SlackClientSecret   string
	JiraClientID        string
	JiraClientSecret    string
	// CronSecret authenticates /api/v1/internal/cron/* calls (for example from Vercel Cron).
	// When empty those endpoints are disabled.
	CronSecret string
}

func (c *Config) SlackOAuthEnabled() bool {
	return c.SlackClientID != "" && c.SlackClientSecret != ""
}

func (c *Config) JiraOAuthEnabled() bool {
	return c.JiraClientID != "" && c.JiraClientSecret != ""
}

// IsPlatformAdmin reports whether email is listed in PLATFORM_ADMIN_EMAILS.
func (c *Config) IsPlatformAdmin(email string) bool {
	e := strings.ToLower(strings.TrimSpace(email))
	if e == "" {
		return false
	}
	for _, adm := range c.PlatformAdminEmails {
		if adm == e {
			return true
		}
	}
	return false
}

// EmailEnabled reports whether transactional email (Resend) is configured.
func (c *Config) EmailEnabled() bool {
	return c.ResendAPIKey != ""
}

func Load() *Config {
	port := getenv("PORT", "8080")
	appURL := getenv("APP_URL", "http://localhost:3000")
	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = os.Getenv("DATABASE_URL_UNPOOLED")
	}

	rawKey := getenv("APP_ENCRYPTION_KEY", "chainmark-dev-encryption-key-change-in-prod")
	keySum := sha256.Sum256([]byte(rawKey))

	originsRaw := getenv("ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
	var origins []string
	for _, o := range strings.Split(originsRaw, ",") {
		o = strings.TrimSpace(o)
		if o != "" {
			origins = append(origins, o)
		}
	}

	var platformAdmins []string
	for _, a := range strings.Split(os.Getenv("PLATFORM_ADMIN_EMAILS"), ",") {
		a = strings.ToLower(strings.TrimSpace(a))
		if a != "" {
			platformAdmins = append(platformAdmins, a)
		}
	}

	return &Config{
		Port:                port,
		AppURL:              strings.TrimRight(appURL, "/"),
		DatabaseURL:         dbURL,
		RedisURL:            os.Getenv("REDIS_URL"),
		EncryptionKey:       keySum[:],
		SessionSecret:       getenv("SESSION_SECRET", hex.EncodeToString(keySum[:])),
		ClamdAddr:           os.Getenv("CLAMD_ADDR"),
		ResendAPIKey:        os.Getenv("RESEND_API_KEY"),
		EmailFrom:           getenv("EMAIL_FROM", "alerts@chainmark.local"),
		AnthropicAPIKey:     os.Getenv("ANTHROPIC_API_KEY"),
		GeminiAPIKey:        os.Getenv("GEMINI_API_KEY"),
		OpenAIAPIKey:        os.Getenv("OPENAI_API_KEY"),
		R2AccountID:         os.Getenv("R2_ACCOUNT_ID"),
		R2AccessKeyID:       os.Getenv("R2_ACCESS_KEY_ID"),
		R2SecretAccessKey:   os.Getenv("R2_SECRET_ACCESS_KEY"),
		R2BucketName:        getenv("R2_BUCKET_NAME", "chainmark-docs"),
		AllowedOrigins:      origins,
		PlatformAdminEmails: platformAdmins,
		SlackClientID:       strings.TrimSpace(os.Getenv("SLACK_CLIENT_ID")),
		SlackClientSecret:   strings.TrimSpace(os.Getenv("SLACK_CLIENT_SECRET")),
		JiraClientID:        strings.TrimSpace(os.Getenv("JIRA_CLIENT_ID")),
		JiraClientSecret:    strings.TrimSpace(os.Getenv("JIRA_CLIENT_SECRET")),
		CronSecret:          os.Getenv("CRON_SECRET"),
	}
}

func getenv(k, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		return v
	}
	return fallback
}
