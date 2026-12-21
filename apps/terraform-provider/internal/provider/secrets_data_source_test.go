package provider

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strconv"
	"sync"
	"testing"

	"github.com/hashicorp/terraform-plugin-framework/providerserver"
	"github.com/hashicorp/terraform-plugin-go/tfprotov6"
	"github.com/hashicorp/terraform-plugin-testing/helper/resource"
	"github.com/hashicorp/terraform-plugin-testing/terraform"
)

func testAccProtoV6ProviderFactories() map[string]func() (tfprotov6.ProviderServer, error) {
	return map[string]func() (tfprotov6.ProviderServer, error){
		"relic": providerserver.NewProtocol6WithError(New("test")()),
	}
}

type exportRequestRecord struct {
	Method  string
	Path    string
	Auth    string
	OIDC    string
	Body    ExportRequest
	RawBody string
}

type mockRelicServer struct {
	t      *testing.T
	vector cryptoVector
	token  string
	server *httptest.Server

	mu           sync.Mutex
	requests     []exportRequestRecord
	oidc         string
	forcedStatus int
	forcedBody   string
	corruptKey   string
}

func newMockRelicServer(t *testing.T, vector cryptoVector) *mockRelicServer {
	t.Helper()

	mock := &mockRelicServer{
		t:      t,
		vector: vector,
		token:  vector.ServiceToken,
	}
	mock.server = httptest.NewServer(http.HandlerFunc(mock.handle))
	t.Cleanup(mock.server.Close)
	return mock
}

func (m *mockRelicServer) requireOIDC(token string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.oidc = token
}

func (m *mockRelicServer) failWith(status int, body string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.forcedStatus = status
	m.forcedBody = body
}

func (m *mockRelicServer) corruptSecret(key string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.corruptKey = key
}

func (m *mockRelicServer) lastRequest() (exportRequestRecord, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(m.requests) == 0 {
		return exportRequestRecord{}, false
	}
	return m.requests[len(m.requests)-1], true
}

func (m *mockRelicServer) handle(w http.ResponseWriter, r *http.Request) {
	raw, err := io.ReadAll(r.Body)
	if err != nil {
		http.Error(w, "failed to read body", http.StatusInternalServerError)
		return
	}

	var req ExportRequest
	_ = json.Unmarshal(raw, &req)

	m.mu.Lock()
	m.requests = append(m.requests, exportRequestRecord{
		Method:  r.Method,
		Path:    r.URL.Path,
		Auth:    r.Header.Get("Authorization"),
		OIDC:    r.Header.Get("X-Oidc-Token"),
		Body:    req,
		RawBody: string(raw),
	})
	forcedStatus, forcedBody := m.forcedStatus, m.forcedBody
	oidc, corruptKey := m.oidc, m.corruptKey
	m.mu.Unlock()

	if r.Method != http.MethodPost || r.URL.Path != "/api/sa/secrets/export" {
		http.NotFound(w, r)
		return
	}
	if forcedStatus != 0 {
		w.WriteHeader(forcedStatus)
		_, _ = io.WriteString(w, forcedBody)
		return
	}
	if r.Header.Get("Authorization") != "Bearer "+m.token {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = io.WriteString(w, `{"error":"Invalid service token","code":"UNAUTHORIZED"}`)
		return
	}
	if oidc != "" && r.Header.Get("X-Oidc-Token") != oidc {
		w.WriteHeader(http.StatusForbidden)
		_, _ = io.WriteString(w, `{"error":"OIDC token required","code":"OIDC_TOKEN_REQUIRED"}`)
		return
	}

	secrets := make([]EncryptedSecret, 0, len(m.vector.Secrets))
	if req.EnvironmentName != "empty" {
		for _, secret := range m.vector.Secrets {
			if req.Scope != "" && secret.Scope != req.Scope {
				continue
			}

			encryptedValue := secret.EncryptedValue
			if secret.Key == corruptKey {
				encryptedValue = corruptEncryptedValue(m.t, encryptedValue)
			}

			secrets = append(secrets, EncryptedSecret{
				ID:             "secret_" + secret.Key,
				Key:            secret.Key,
				EncryptedValue: encryptedValue,
				Scope:          secret.Scope,
				ValueType:      secret.ValueType,
			})
		}
	}

	var folderID *string
	if req.FolderName != "" {
		id := "folder_" + req.FolderName
		folderID = &id
	}

	response := ExportResponse{
		Secrets:             secrets,
		Count:               len(secrets),
		EnvironmentID:       "env_" + req.EnvironmentName,
		FolderID:            folderID,
		EncryptedProjectKey: m.vector.EncryptedProjectKey,
		EncryptedPrivateKey: m.vector.EncryptedPrivateKey,
		Salt:                m.vector.Salt,
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(response)
}

func corruptEncryptedValue(t *testing.T, encoded string) string {
	t.Helper()

	raw, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		t.Errorf("decode encrypted value: %v", err)
		return encoded
	}
	raw[len(raw)-1] ^= 0xff
	return base64.StdEncoding.EncodeToString(raw)
}

func clearRelicEnv(t *testing.T) {
	t.Helper()
	t.Setenv("RELIC_SERVICE_TOKEN", "")
	t.Setenv("RELIC_CONVEX_SITE_URL", "")
	t.Setenv("RELIC_OIDC_TOKEN", "")
}

func runMockAcceptanceTest(t *testing.T, testCase resource.TestCase) {
	t.Helper()
	// The testing framework reattaches providers by address. Use the provider's
	// real namespace so required_providers can name heycupola/relic.
	t.Setenv("TF_ACC_PROVIDER_NAMESPACE", "heycupola")
	testCase.ProtoV6ProviderFactories = testAccProtoV6ProviderFactories()
	resource.UnitTest(t, testCase)
}

func testAccProviderConfig(endpoint, token string) string {
	return fmt.Sprintf(`
provider "relic" {
  endpoint = %q
  token    = %q
}
`, endpoint, token)
}

func testAccConfig(providerBlock, dataSourceBody string) string {
	return fmt.Sprintf(`
terraform {
  required_providers {
    relic = {
      source = "heycupola/relic"
    }
  }
}
%s
data "relic_secrets" "test" {
%s
}
`, providerBlock, dataSourceBody)
}

func checkExportRequest(mock *mockRelicServer, want ExportRequest, wantOIDC string) resource.TestCheckFunc {
	return func(*terraform.State) error {
		got, ok := mock.lastRequest()
		if !ok {
			return errors.New("mock backend received no export request")
		}
		if got.Method != http.MethodPost {
			return fmt.Errorf("method = %q, want POST", got.Method)
		}
		if got.Path != "/api/sa/secrets/export" {
			return fmt.Errorf("path = %q, want /api/sa/secrets/export", got.Path)
		}
		if got.Auth != "Bearer "+mock.token {
			return errors.New("Authorization header did not carry the service token")
		}
		if got.OIDC != wantOIDC {
			return errors.New("X-Oidc-Token header did not match the expected OIDC token")
		}
		if got.Body.EnvironmentName != want.EnvironmentName {
			return fmt.Errorf("environmentName = %q, want %q", got.Body.EnvironmentName, want.EnvironmentName)
		}
		if got.Body.FolderName != want.FolderName {
			return fmt.Errorf("folderName = %q, want %q", got.Body.FolderName, want.FolderName)
		}
		if got.Body.Scope != want.Scope {
			return fmt.Errorf("scope = %q, want %q", got.Body.Scope, want.Scope)
		}
		return nil
	}
}

func secretValueChecks(vector cryptoVector, include func(cryptoVectorSecret) bool) []resource.TestCheckFunc {
	checks := make([]resource.TestCheckFunc, 0, len(vector.Secrets)+1)
	count := 0
	for _, secret := range vector.Secrets {
		if !include(secret) {
			continue
		}
		count++
		checks = append(checks, resource.TestCheckResourceAttr(
			"data.relic_secrets.test",
			"secrets."+secret.Key,
			secret.Plaintext,
		))
	}
	checks = append(checks, resource.TestCheckResourceAttr(
		"data.relic_secrets.test",
		"secrets.%",
		strconv.Itoa(count),
	))
	return checks
}

func TestSecretsDataSourceRead(t *testing.T) {
	vector := loadCryptoVector(t)
	mock := newMockRelicServer(t, vector)
	clearRelicEnv(t)

	checks := []resource.TestCheckFunc{
		resource.TestCheckResourceAttr("data.relic_secrets.test", "environment", "production"),
		resource.TestCheckResourceAttr("data.relic_secrets.test", "environment_id", "env_production"),
		resource.TestCheckNoResourceAttr("data.relic_secrets.test", "folder_id"),
		checkExportRequest(mock, ExportRequest{EnvironmentName: "production"}, ""),
	}
	checks = append(checks, secretValueChecks(vector, func(cryptoVectorSecret) bool { return true })...)

	runMockAcceptanceTest(t, resource.TestCase{
		Steps: []resource.TestStep{
			{
				Config: testAccConfig(
					testAccProviderConfig(mock.server.URL, vector.ServiceToken),
					`  environment = "production"`,
				),
				Check: resource.ComposeAggregateTestCheckFunc(checks...),
			},
		},
	})
}

func TestSecretsDataSourceFolderAndScope(t *testing.T) {
	vector := loadCryptoVector(t)
	mock := newMockRelicServer(t, vector)
	clearRelicEnv(t)

	checks := []resource.TestCheckFunc{
		resource.TestCheckResourceAttr("data.relic_secrets.test", "environment_id", "env_production"),
		resource.TestCheckResourceAttr("data.relic_secrets.test", "folder_id", "folder_api"),
		resource.TestCheckNoResourceAttr("data.relic_secrets.test", "secrets.PUBLIC_API_URL"),
		checkExportRequest(mock, ExportRequest{
			EnvironmentName: "production",
			FolderName:      "api",
			Scope:           "server",
		}, ""),
	}
	checks = append(checks, secretValueChecks(vector, func(secret cryptoVectorSecret) bool {
		return secret.Scope == "server"
	})...)

	runMockAcceptanceTest(t, resource.TestCase{
		Steps: []resource.TestStep{
			{
				Config: testAccConfig(
					testAccProviderConfig(mock.server.URL, vector.ServiceToken),
					`  environment = "production"
  folder      = "api"
  scope       = "server"`,
				),
				Check: resource.ComposeAggregateTestCheckFunc(checks...),
			},
		},
	})
}

func TestSecretsDataSourceOIDCFromEnvironment(t *testing.T) {
	vector := loadCryptoVector(t)
	mock := newMockRelicServer(t, vector)
	clearRelicEnv(t)
	t.Setenv("RELIC_OIDC_TOKEN", "oidc-env-token")
	mock.requireOIDC("oidc-env-token")

	checks := []resource.TestCheckFunc{
		checkExportRequest(mock, ExportRequest{EnvironmentName: "production"}, "oidc-env-token"),
	}
	checks = append(checks, secretValueChecks(vector, func(cryptoVectorSecret) bool { return true })...)

	runMockAcceptanceTest(t, resource.TestCase{
		Steps: []resource.TestStep{
			{
				Config: testAccConfig(
					testAccProviderConfig(mock.server.URL, vector.ServiceToken),
					`  environment = "production"`,
				),
				Check: resource.ComposeAggregateTestCheckFunc(checks...),
			},
		},
	})
}

func TestSecretsDataSourceTokenAndEndpointFromEnvironment(t *testing.T) {
	vector := loadCryptoVector(t)
	mock := newMockRelicServer(t, vector)
	clearRelicEnv(t)
	t.Setenv("RELIC_SERVICE_TOKEN", vector.ServiceToken)
	t.Setenv("RELIC_CONVEX_SITE_URL", mock.server.URL)

	checks := []resource.TestCheckFunc{
		resource.TestCheckResourceAttr("data.relic_secrets.test", "environment_id", "env_production"),
		checkExportRequest(mock, ExportRequest{EnvironmentName: "production"}, ""),
	}
	checks = append(checks, secretValueChecks(vector, func(cryptoVectorSecret) bool { return true })...)

	runMockAcceptanceTest(t, resource.TestCase{
		Steps: []resource.TestStep{
			{
				Config: testAccConfig("", `  environment = "production"`),
				Check:  resource.ComposeAggregateTestCheckFunc(checks...),
			},
		},
	})
}

func TestSecretsDataSourceMissingToken(t *testing.T) {
	vector := loadCryptoVector(t)
	mock := newMockRelicServer(t, vector)
	clearRelicEnv(t)

	runMockAcceptanceTest(t, resource.TestCase{
		Steps: []resource.TestStep{
			{
				Config: testAccConfig(
					fmt.Sprintf("provider \"relic\" {\n  endpoint = %q\n}", mock.server.URL),
					`  environment = "production"`,
				),
				ExpectError: regexp.MustCompile(`Missing Relic service account token`),
			},
		},
	})
}

func TestSecretsDataSourceInvalidScope(t *testing.T) {
	vector := loadCryptoVector(t)
	mock := newMockRelicServer(t, vector)
	clearRelicEnv(t)

	runMockAcceptanceTest(t, resource.TestCase{
		Steps: []resource.TestStep{
			{
				Config: testAccConfig(
					testAccProviderConfig(mock.server.URL, vector.ServiceToken),
					`  environment = "production"
  scope       = "invalid"`,
				),
				ExpectError: regexp.MustCompile(`value must be one of`),
			},
		},
	})
}

func TestSecretsDataSourceBackendError(t *testing.T) {
	vector := loadCryptoVector(t)
	mock := newMockRelicServer(t, vector)
	mock.failWith(http.StatusUnauthorized, `{"error":"Invalid service token","code":"UNAUTHORIZED"}`)
	clearRelicEnv(t)

	runMockAcceptanceTest(t, resource.TestCase{
		Steps: []resource.TestStep{
			{
				Config: testAccConfig(
					testAccProviderConfig(mock.server.URL, vector.ServiceToken),
					`  environment = "production"`,
				),
				ExpectError: regexp.MustCompile(`Invalid service token`),
			},
		},
	})
}

func TestSecretsDataSourceEmptyEnvironment(t *testing.T) {
	vector := loadCryptoVector(t)
	mock := newMockRelicServer(t, vector)
	clearRelicEnv(t)

	runMockAcceptanceTest(t, resource.TestCase{
		Steps: []resource.TestStep{
			{
				Config: testAccConfig(
					testAccProviderConfig(mock.server.URL, vector.ServiceToken),
					`  environment = "empty"`,
				),
				Check: resource.ComposeAggregateTestCheckFunc(
					resource.TestCheckResourceAttr("data.relic_secrets.test", "environment_id", "env_empty"),
					resource.TestCheckResourceAttr("data.relic_secrets.test", "secrets.%", "0"),
					resource.TestCheckNoResourceAttr("data.relic_secrets.test", "secrets.DATABASE_URL"),
					checkExportRequest(mock, ExportRequest{EnvironmentName: "empty"}, ""),
				),
			},
		},
	})
}

func TestSecretsDataSourceDecryptionError(t *testing.T) {
	vector := loadCryptoVector(t)
	mock := newMockRelicServer(t, vector)
	mock.corruptSecret("DATABASE_URL")
	clearRelicEnv(t)

	runMockAcceptanceTest(t, resource.TestCase{
		Steps: []resource.TestStep{
			{
				Config: testAccConfig(
					testAccProviderConfig(mock.server.URL, vector.ServiceToken),
					`  environment = "production"`,
				),
				ExpectError: regexp.MustCompile(`Failed to decrypt secret`),
			},
		},
	})
}
