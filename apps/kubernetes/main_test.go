package main

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func clearConfigEnv(t *testing.T) {
	t.Helper()

	for _, name := range []string{
		"LISTEN_ADDR",
		"RELIC_API_URL",
		"RELIC_API_TIMEOUT",
		"RELIC_SERVICE_TOKEN",
		"RELIC_SERVICE_TOKEN_FILE",
		"RELIC_OIDC_TOKEN",
		"RELIC_OIDC_TOKEN_FILE",
	} {
		t.Setenv(name, "")
	}
}

func TestLoadConfigDefaults(t *testing.T) {
	clearConfigEnv(t)
	t.Setenv("RELIC_SERVICE_TOKEN", "rsk_test")

	cfg, err := loadConfig()
	if err != nil {
		t.Fatalf("loadConfig returned an error: %v", err)
	}
	if cfg.listenAddr != ":8080" {
		t.Errorf("listenAddr = %q, want :8080", cfg.listenAddr)
	}
	if cfg.relicAPIURL != defaultRelicAPIURL {
		t.Errorf("relicAPIURL = %q, want %q", cfg.relicAPIURL, defaultRelicAPIURL)
	}
	if cfg.apiTimeout != 15*time.Second {
		t.Errorf("apiTimeout = %s, want 15s", cfg.apiTimeout)
	}
	if cfg.serviceToken.value != "rsk_test" {
		t.Errorf("service token was not loaded")
	}
	if cfg.oidcToken.configured() {
		t.Error("OIDC token should not be configured by default")
	}
}

func TestLoadConfigOverrides(t *testing.T) {
	clearConfigEnv(t)
	tokenPath := filepath.Join(t.TempDir(), "service-token")
	if err := os.WriteFile(tokenPath, []byte("rsk_from_file"), 0o600); err != nil {
		t.Fatalf("write token file: %v", err)
	}
	t.Setenv("LISTEN_ADDR", "127.0.0.1:9090")
	t.Setenv("RELIC_API_URL", "https://relic.example.com/")
	t.Setenv("RELIC_API_TIMEOUT", "3s")
	t.Setenv("RELIC_SERVICE_TOKEN_FILE", tokenPath)
	t.Setenv("RELIC_OIDC_TOKEN", "oidc-value")

	cfg, err := loadConfig()
	if err != nil {
		t.Fatalf("loadConfig returned an error: %v", err)
	}
	if cfg.listenAddr != "127.0.0.1:9090" {
		t.Errorf("listenAddr = %q", cfg.listenAddr)
	}
	if cfg.relicAPIURL != "https://relic.example.com" {
		t.Errorf("relicAPIURL = %q, want trailing slash trimmed", cfg.relicAPIURL)
	}
	if cfg.apiTimeout != 3*time.Second {
		t.Errorf("apiTimeout = %s, want 3s", cfg.apiTimeout)
	}
	if cfg.serviceToken.file != tokenPath {
		t.Errorf("service token file was not loaded")
	}
	if cfg.oidcToken.value != "oidc-value" {
		t.Errorf("OIDC token was not loaded")
	}
}

func TestLoadConfigRequiresServiceToken(t *testing.T) {
	clearConfigEnv(t)

	if _, err := loadConfig(); err == nil {
		t.Fatal("expected an error when no service token is configured")
	}
}

func TestLoadConfigRejectsInvalidAPIURL(t *testing.T) {
	clearConfigEnv(t)
	t.Setenv("RELIC_SERVICE_TOKEN", "rsk_test")

	for _, value := range []string{"relic.example.com", "ftp://relic.example.com", "https://"} {
		t.Setenv("RELIC_API_URL", value)
		if _, err := loadConfig(); err == nil {
			t.Errorf("expected an error for RELIC_API_URL=%q", value)
		}
	}
}

func TestLoadConfigRejectsInvalidTimeout(t *testing.T) {
	clearConfigEnv(t)
	t.Setenv("RELIC_SERVICE_TOKEN", "rsk_test")

	for _, value := range []string{"soon", "0s", "-5s"} {
		t.Setenv("RELIC_API_TIMEOUT", value)
		if _, err := loadConfig(); err == nil {
			t.Errorf("expected an error for RELIC_API_TIMEOUT=%q", value)
		}
	}
}
