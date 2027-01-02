package provider

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestClientExportSecrets(t *testing.T) {
	var (
		gotMethod      string
		gotPath        string
		gotAuth        string
		gotOIDC        string
		gotContentType string
		gotBody        ExportRequest
	)

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotMethod = r.Method
		gotPath = r.URL.Path
		gotAuth = r.Header.Get("Authorization")
		gotOIDC = r.Header.Get("X-Oidc-Token")
		gotContentType = r.Header.Get("Content-Type")
		if err := json.NewDecoder(r.Body).Decode(&gotBody); err != nil {
			t.Errorf("decode request body: %v", err)
		}

		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{
			"secrets": [
				{"id": "s1", "key": "API_KEY", "encryptedValue": "ZW5jcnlwdGVk", "scope": "server", "valueType": "string"}
			],
			"count": 1,
			"environmentId": "env_123",
			"folderId": "folder_456",
			"encryptedProjectKey": "sa_enc_project_key",
			"encryptedPrivateKey": "sa_enc_private_key",
			"salt": "sa_salt"
		}`)
	}))
	defer server.Close()

	client := NewClient(server.URL+"/", "rsk_test_token", "oidc-jwt")
	result, err := client.ExportSecrets(context.Background(), ExportRequest{
		EnvironmentName: "production",
		FolderName:      "api",
		Scope:           "server",
	})
	if err != nil {
		t.Fatalf("ExportSecrets: %v", err)
	}

	if gotMethod != http.MethodPost {
		t.Errorf("method = %q, want POST", gotMethod)
	}
	if gotPath != "/api/sa/secrets/export" {
		t.Errorf("path = %q, want /api/sa/secrets/export", gotPath)
	}
	if gotAuth != "Bearer rsk_test_token" {
		t.Errorf("Authorization = %q, want Bearer rsk_test_token", gotAuth)
	}
	if gotOIDC != "oidc-jwt" {
		t.Errorf("X-Oidc-Token = %q, want oidc-jwt", gotOIDC)
	}
	if gotContentType != "application/json" {
		t.Errorf("Content-Type = %q, want application/json", gotContentType)
	}
	if gotBody.EnvironmentName != "production" || gotBody.FolderName != "api" || gotBody.Scope != "server" {
		t.Errorf("request body = %+v", gotBody)
	}

	if result.Count != 1 || len(result.Secrets) != 1 {
		t.Fatalf("result secrets = %d (count %d), want 1", len(result.Secrets), result.Count)
	}
	if result.EnvironmentID != "env_123" {
		t.Errorf("environmentId = %q, want env_123", result.EnvironmentID)
	}
	if result.FolderID == nil || *result.FolderID != "folder_456" {
		t.Errorf("folderId = %v, want folder_456", result.FolderID)
	}
	if result.Secrets[0].Key != "API_KEY" || result.Secrets[0].EncryptedValue != "ZW5jcnlwdGVk" {
		t.Errorf("secret = %+v", result.Secrets[0])
	}
	if result.EncryptedProjectKey != "sa_enc_project_key" || result.EncryptedPrivateKey != "sa_enc_private_key" || result.Salt != "sa_salt" {
		t.Errorf("key material fields were not decoded: %+v", result)
	}
}

func TestClientExportSecretsOmitsEmptyFiltersAndOIDC(t *testing.T) {
	var (
		gotRawBody string
		gotOIDC    string
		gotFolder  *string
		gotScope   *string
	)

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, err := io.ReadAll(r.Body)
		if err != nil {
			t.Errorf("read request body: %v", err)
		}
		gotRawBody = string(raw)
		gotOIDC = r.Header.Get("X-Oidc-Token")

		var body map[string]json.RawMessage
		if err := json.Unmarshal(raw, &body); err != nil {
			t.Errorf("decode request body: %v", err)
		}
		if raw, ok := body["folderName"]; ok {
			value := string(raw)
			gotFolder = &value
		}
		if raw, ok := body["scope"]; ok {
			value := string(raw)
			gotScope = &value
		}

		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{
			"secrets": [],
			"count": 0,
			"environmentId": "env_123",
			"folderId": null,
			"encryptedProjectKey": "k",
			"encryptedPrivateKey": "p",
			"salt": "s"
		}`)
	}))
	defer server.Close()

	client := NewClient(server.URL, "rsk_test_token", "")
	result, err := client.ExportSecrets(context.Background(), ExportRequest{EnvironmentName: "staging"})
	if err != nil {
		t.Fatalf("ExportSecrets: %v", err)
	}

	if !strings.Contains(gotRawBody, `"environmentName":"staging"`) {
		t.Errorf("request body = %s, want environmentName", gotRawBody)
	}
	if !strings.Contains(gotRawBody, `"consumer":{"kind":"terraform"}`) {
		t.Errorf("request body = %s, want the consumer", gotRawBody)
	}
	if gotFolder != nil {
		t.Errorf("folderName should be omitted, got %s", *gotFolder)
	}
	if gotScope != nil {
		t.Errorf("scope should be omitted, got %s", *gotScope)
	}
	if gotOIDC != "" {
		t.Errorf("X-Oidc-Token should be omitted, got %q", gotOIDC)
	}
	if result.FolderID != nil {
		t.Errorf("folderId = %v, want nil", result.FolderID)
	}
	if len(result.Secrets) != 0 {
		t.Errorf("secrets = %d, want 0", len(result.Secrets))
	}
}

func TestClientExportSecretsAPIError(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = io.WriteString(w, `{"error":"Invalid service token","code":"UNAUTHORIZED"}`)
	}))
	defer server.Close()

	client := NewClient(server.URL, "rsk_super_secret_token", "")
	_, err := client.ExportSecrets(context.Background(), ExportRequest{EnvironmentName: "production"})
	if err == nil {
		t.Fatal("expected an error")
	}

	message := err.Error()
	for _, want := range []string{"401", "UNAUTHORIZED", "Invalid service token"} {
		if !strings.Contains(message, want) {
			t.Errorf("error %q does not contain %q", message, want)
		}
	}
	if strings.Contains(message, "rsk_super_secret_token") {
		t.Errorf("error leaked the service token: %q", message)
	}
}

func TestClientExportSecretsPlainTextError(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
		_, _ = io.WriteString(w, "upstream unavailable")
	}))
	defer server.Close()

	client := NewClient(server.URL, "rsk_test_token", "")
	_, err := client.ExportSecrets(context.Background(), ExportRequest{EnvironmentName: "production"})
	if err == nil {
		t.Fatal("expected an error")
	}
	if !strings.Contains(err.Error(), "502") || !strings.Contains(err.Error(), "upstream unavailable") {
		t.Errorf("error = %q", err)
	}
}

func TestClientExportSecretsMalformedResponse(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"secrets": [`)
	}))
	defer server.Close()

	client := NewClient(server.URL, "rsk_test_token", "")
	if _, err := client.ExportSecrets(context.Background(), ExportRequest{EnvironmentName: "production"}); err == nil {
		t.Fatal("expected an error")
	}
}
