package main

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

type recordedBody struct {
	exportRequest
	Consumer consumer `json:"consumer"`
}

type recordedRequest struct {
	Method        string
	Path          string
	Authorization string
	OIDCToken     string
	ContentType   string
	Body          recordedBody
}

type fakeRelicAPI struct {
	server *httptest.Server

	mu       sync.Mutex
	requests []recordedRequest
}

func newFakeRelicAPI(t *testing.T, vector testVector) *fakeRelicAPI {
	t.Helper()

	fake := &fakeRelicAPI{}
	export := vectorExport(vector)

	fake.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body recordedBody
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Errorf("fake Relic API could not decode request body: %v", err)
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}

		fake.mu.Lock()
		fake.requests = append(fake.requests, recordedRequest{
			Method:        r.Method,
			Path:          r.URL.Path,
			Authorization: r.Header.Get("Authorization"),
			OIDCToken:     r.Header.Get("X-Oidc-Token"),
			ContentType:   r.Header.Get("Content-Type"),
			Body:          body,
		})
		fake.mu.Unlock()

		payload, err := json.Marshal(export)
		if err != nil {
			t.Errorf("fake Relic API could not encode response: %v", err)
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(payload)
	}))
	t.Cleanup(fake.server.Close)
	return fake
}

func (f *fakeRelicAPI) recorded() []recordedRequest {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]recordedRequest(nil), f.requests...)
}

func newTestHandler(t *testing.T, fakeURL string, serviceToken, oidcToken tokenSource, logger *slog.Logger) http.Handler {
	t.Helper()

	if logger == nil {
		logger = slog.New(slog.NewTextHandler(io.Discard, nil))
	}
	client := newRelicClient(fakeURL, serviceToken, oidcToken, &http.Client{Timeout: 2 * time.Second})
	return newHandler(logger, client)
}

func doRequest(t *testing.T, handler http.Handler, method, target, contentType string, body io.Reader) *httptest.ResponseRecorder {
	t.Helper()

	req := httptest.NewRequest(method, target, body)
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec
}

func decodeJSON[T any](t *testing.T, rec *httptest.ResponseRecorder) T {
	t.Helper()

	var value T
	if err := json.Unmarshal(rec.Body.Bytes(), &value); err != nil {
		t.Fatalf("decode response %q: %v", rec.Body.String(), err)
	}
	return value
}

func TestGetSecretsReturnsDecryptedMap(t *testing.T) {
	vector := loadTestVector(t)
	fake := newFakeRelicAPI(t, vector)
	var logs bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logs, nil))
	handler := newTestHandler(t, fake.server.URL, tokenSource{value: vector.ServiceToken}, tokenSource{}, logger)

	rec := doRequest(t, handler, http.MethodGet, "/v1/secrets?environment=production", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("got status %d, want 200: %s", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("Content-Type"); got != "application/json" {
		t.Errorf("Content-Type = %q, want application/json", got)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Errorf("Cache-Control = %q, want no-store", got)
	}
	if got := rec.Header().Get("X-Content-Type-Options"); got != "nosniff" {
		t.Errorf("X-Content-Type-Options = %q, want nosniff", got)
	}

	got := decodeJSON[map[string]string](t, rec)
	if want := expectedSecretMap(vector); !reflect.DeepEqual(got, want) {
		t.Fatalf("response map does not match vector\n got: %#v\nwant: %#v", got, want)
	}

	requests := fake.recorded()
	if len(requests) != 1 {
		t.Fatalf("Relic API received %d requests, want 1", len(requests))
	}
	apiReq := requests[0]
	if apiReq.Method != http.MethodPost || apiReq.Path != "/api/sa/secrets/export" {
		t.Errorf("Relic API request = %s %s, want POST /api/sa/secrets/export", apiReq.Method, apiReq.Path)
	}
	if apiReq.Authorization != "Bearer "+vector.ServiceToken {
		t.Errorf("Authorization header was not the service token bearer")
	}
	if apiReq.ContentType != "application/json" {
		t.Errorf("Content-Type = %q, want application/json", apiReq.ContentType)
	}
	if apiReq.Body.EnvironmentName != "production" {
		t.Errorf("environmentName = %q, want production", apiReq.Body.EnvironmentName)
	}
	if apiReq.Body.Consumer.Kind != "kubernetes" {
		t.Errorf("consumer kind = %q, want kubernetes", apiReq.Body.Consumer.Kind)
	}
	if apiReq.Body.FolderName != "" || apiReq.Body.Scope != "" || len(apiReq.Body.Keys) != 0 {
		t.Errorf("unexpected filters forwarded: %#v", apiReq.Body)
	}

	logged := logs.String()
	for _, secret := range vector.Secrets {
		if strings.Contains(logged, secret.ExpectedValue) {
			t.Errorf("logs leaked plaintext for %q", secret.Key)
		}
	}
	if strings.Contains(logged, vector.ServiceToken) {
		t.Error("logs leaked the service token")
	}
}

func TestGetSecretsForwardsFilters(t *testing.T) {
	vector := loadTestVector(t)
	fake := newFakeRelicAPI(t, vector)
	handler := newTestHandler(t, fake.server.URL, tokenSource{value: vector.ServiceToken}, tokenSource{}, nil)

	rec := doRequest(
		t,
		handler,
		http.MethodGet,
		"/v1/secrets?environment=production&folder=backend&scope=server&keys=DATABASE_URL,API_KEY&keys=DATABASE_URL,REDIS_URL",
		"",
		nil,
	)
	if rec.Code != http.StatusOK {
		t.Fatalf("got status %d, want 200: %s", rec.Code, rec.Body.String())
	}

	requests := fake.recorded()
	if len(requests) != 1 {
		t.Fatalf("Relic API received %d requests, want 1", len(requests))
	}
	body := requests[0].Body
	if body.EnvironmentName != "production" || body.FolderName != "backend" || body.Scope != "server" {
		t.Errorf("filters were not forwarded: %#v", body)
	}
	wantKeys := []string{"DATABASE_URL", "API_KEY", "REDIS_URL"}
	if !reflect.DeepEqual(body.Keys, wantKeys) {
		t.Errorf("keys = %#v, want %#v", body.Keys, wantKeys)
	}
}

func TestPostSecretsAcceptsJSONBody(t *testing.T) {
	vector := loadTestVector(t)
	fake := newFakeRelicAPI(t, vector)
	handler := newTestHandler(t, fake.server.URL, tokenSource{value: vector.ServiceToken}, tokenSource{}, nil)

	body := `{"environmentName":"staging","folderName":"api","scope":"shared","keys":["DATABASE_URL"," API_KEY "]}`
	rec := doRequest(t, handler, http.MethodPost, "/v1/secrets", "application/json; charset=utf-8", strings.NewReader(body))
	if rec.Code != http.StatusOK {
		t.Fatalf("got status %d, want 200: %s", rec.Code, rec.Body.String())
	}

	got := decodeJSON[map[string]string](t, rec)
	if want := expectedSecretMap(vector); !reflect.DeepEqual(got, want) {
		t.Fatalf("response map does not match vector")
	}

	requests := fake.recorded()
	if len(requests) != 1 {
		t.Fatalf("Relic API received %d requests, want 1", len(requests))
	}
	apiReq := requests[0].Body
	if apiReq.EnvironmentName != "staging" || apiReq.FolderName != "api" || apiReq.Scope != "shared" {
		t.Errorf("filters were not forwarded: %#v", apiReq)
	}
	if want := []string{"DATABASE_URL", "API_KEY"}; !reflect.DeepEqual(apiReq.Keys, want) {
		t.Errorf("keys = %#v, want %#v", apiReq.Keys, want)
	}
}

func TestPostSecretsAcceptsEnvironmentAlias(t *testing.T) {
	vector := loadTestVector(t)
	fake := newFakeRelicAPI(t, vector)
	handler := newTestHandler(t, fake.server.URL, tokenSource{value: vector.ServiceToken}, tokenSource{}, nil)

	rec := doRequest(t, handler, http.MethodPost, "/v1/secrets", "application/json", strings.NewReader(`{"environment":"preview"}`))
	if rec.Code != http.StatusOK {
		t.Fatalf("got status %d, want 200: %s", rec.Code, rec.Body.String())
	}
	requests := fake.recorded()
	if len(requests) != 1 || requests[0].Body.EnvironmentName != "preview" {
		t.Fatalf("environment alias was not forwarded: %#v", requests)
	}
}

func TestPostSecretsRejectsWrongContentType(t *testing.T) {
	vector := loadTestVector(t)
	fake := newFakeRelicAPI(t, vector)
	handler := newTestHandler(t, fake.server.URL, tokenSource{value: vector.ServiceToken}, tokenSource{}, nil)

	rec := doRequest(t, handler, http.MethodPost, "/v1/secrets", "text/plain", strings.NewReader(`{"environmentName":"production"}`))
	if rec.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("got status %d, want 415", rec.Code)
	}
	if len(fake.recorded()) != 0 {
		t.Fatal("Relic API should not be called for an invalid request")
	}
}

func TestMissingEnvironmentReturns400(t *testing.T) {
	vector := loadTestVector(t)
	fake := newFakeRelicAPI(t, vector)
	handler := newTestHandler(t, fake.server.URL, tokenSource{value: vector.ServiceToken}, tokenSource{}, nil)

	rec := doRequest(t, handler, http.MethodGet, "/v1/secrets", "", nil)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("got status %d, want 400", rec.Code)
	}
	errBody := decodeJSON[apiError](t, rec)
	if errBody.Code != "INVALID_REQUEST" {
		t.Errorf("code = %q, want INVALID_REQUEST", errBody.Code)
	}
	if len(fake.recorded()) != 0 {
		t.Fatal("Relic API should not be called when environment is missing")
	}
}

func TestInvalidScopeReturns400(t *testing.T) {
	vector := loadTestVector(t)
	fake := newFakeRelicAPI(t, vector)
	handler := newTestHandler(t, fake.server.URL, tokenSource{value: vector.ServiceToken}, tokenSource{}, nil)

	rec := doRequest(t, handler, http.MethodGet, "/v1/secrets?environment=production&scope=bogus", "", nil)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("got status %d, want 400", rec.Code)
	}
	if len(fake.recorded()) != 0 {
		t.Fatal("Relic API should not be called for an invalid scope")
	}
}

func TestUpstreamNotFoundMapsTo404(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write([]byte(`{"error":"Environment not found","code":"ENVIRONMENT_NOT_FOUND"}`))
	}))
	t.Cleanup(upstream.Close)

	handler := newTestHandler(t, upstream.URL, tokenSource{value: "rsk_test"}, tokenSource{}, nil)
	rec := doRequest(t, handler, http.MethodGet, "/v1/secrets?environment=missing", "", nil)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("got status %d, want 404", rec.Code)
	}
	errBody := decodeJSON[apiError](t, rec)
	if errBody.Code != "ENVIRONMENT_NOT_FOUND" || errBody.Error != "Environment not found" {
		t.Errorf("unexpected error body: %#v", errBody)
	}
}

func TestUpstreamAuthFailureMapsTo401(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"error":"Invalid service token","code":"UNAUTHORIZED"}`))
	}))
	t.Cleanup(upstream.Close)

	handler := newTestHandler(t, upstream.URL, tokenSource{value: "rsk_bad"}, tokenSource{}, nil)
	rec := doRequest(t, handler, http.MethodGet, "/v1/secrets?environment=production", "", nil)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("got status %d, want 401", rec.Code)
	}
	errBody := decodeJSON[apiError](t, rec)
	if errBody.Code != "UNAUTHORIZED" || errBody.Error != "Invalid service token" {
		t.Errorf("unexpected error body: %#v", errBody)
	}
}

func TestUpstreamServerErrorMapsTo502(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "boom", http.StatusServiceUnavailable)
	}))
	t.Cleanup(upstream.Close)

	handler := newTestHandler(t, upstream.URL, tokenSource{value: "rsk_test"}, tokenSource{}, nil)
	rec := doRequest(t, handler, http.MethodGet, "/v1/secrets?environment=production", "", nil)
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("got status %d, want 502", rec.Code)
	}
	errBody := decodeJSON[apiError](t, rec)
	if errBody.Code != "RELIC_API_ERROR" {
		t.Errorf("code = %q, want RELIC_API_ERROR", errBody.Code)
	}
}

func TestUpstreamUnavailableReturns502(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {}))
	upstreamURL := upstream.URL
	upstream.Close()

	handler := newTestHandler(t, upstreamURL, tokenSource{value: "rsk_test"}, tokenSource{}, nil)
	rec := doRequest(t, handler, http.MethodGet, "/v1/secrets?environment=production", "", nil)
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("got status %d, want 502", rec.Code)
	}
	errBody := decodeJSON[apiError](t, rec)
	if errBody.Code != "UPSTREAM_ERROR" {
		t.Errorf("code = %q, want UPSTREAM_ERROR", errBody.Code)
	}
}

func TestWrongTokenReturnsDecryptionFailureWithoutPlaintext(t *testing.T) {
	vector := loadTestVector(t)
	fake := newFakeRelicAPI(t, vector)
	var logs bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logs, nil))
	handler := newTestHandler(t, fake.server.URL, tokenSource{value: "rsk_wrong_token"}, tokenSource{}, logger)

	rec := doRequest(t, handler, http.MethodGet, "/v1/secrets?environment=production", "", nil)
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("got status %d, want 500", rec.Code)
	}
	errBody := decodeJSON[apiError](t, rec)
	if errBody.Code != "DECRYPTION_FAILED" {
		t.Errorf("code = %q, want DECRYPTION_FAILED", errBody.Code)
	}
	combined := rec.Body.String() + logs.String()
	for _, secret := range vector.Secrets {
		if strings.Contains(combined, secret.ExpectedValue) {
			t.Errorf("response or logs leaked plaintext for %q", secret.Key)
		}
	}
}

func TestNoSecretsReturnsEmptyObject(t *testing.T) {
	vector := loadTestVector(t)
	export := vectorExport(vector)
	export.Secrets = nil
	export.Count = 0

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(export)
	}))
	t.Cleanup(upstream.Close)

	handler := newTestHandler(t, upstream.URL, tokenSource{value: vector.ServiceToken}, tokenSource{}, nil)
	rec := doRequest(t, handler, http.MethodGet, "/v1/secrets?environment=empty", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("got status %d, want 200: %s", rec.Code, rec.Body.String())
	}
	got := decodeJSON[map[string]string](t, rec)
	if len(got) != 0 {
		t.Fatalf("got %d secrets, want an empty map", len(got))
	}
}

func TestOIDCTokenForwarded(t *testing.T) {
	vector := loadTestVector(t)
	fake := newFakeRelicAPI(t, vector)
	handler := newTestHandler(
		t,
		fake.server.URL,
		tokenSource{value: vector.ServiceToken},
		tokenSource{value: "oidc-token-value"},
		nil,
	)

	rec := doRequest(t, handler, http.MethodGet, "/v1/secrets?environment=production", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("got status %d, want 200: %s", rec.Code, rec.Body.String())
	}
	requests := fake.recorded()
	if len(requests) != 1 || requests[0].OIDCToken != "oidc-token-value" {
		t.Fatalf("OIDC token was not forwarded: %#v", requests)
	}
}

func TestServiceTokenFileIsReadPerRequest(t *testing.T) {
	vector := loadTestVector(t)
	fake := newFakeRelicAPI(t, vector)

	tokenPath := filepath.Join(t.TempDir(), "token")
	if err := os.WriteFile(tokenPath, []byte(vector.ServiceToken+"\n"), 0o600); err != nil {
		t.Fatalf("write token file: %v", err)
	}
	handler := newTestHandler(t, fake.server.URL, tokenSource{file: tokenPath}, tokenSource{}, nil)

	rec := doRequest(t, handler, http.MethodGet, "/v1/secrets?environment=production", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("got status %d, want 200: %s", rec.Code, rec.Body.String())
	}
	if err := os.WriteFile(tokenPath, []byte("rotated-token\n"), 0o600); err != nil {
		t.Fatalf("rewrite token file: %v", err)
	}
	rec = doRequest(t, handler, http.MethodGet, "/v1/secrets?environment=production", "", nil)
	// The fake API still returns the vector encrypted for the old token, so the
	// second request fails to decrypt. The recorded Authorization header proves
	// the file was re-read for the new request.
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("got status %d, want 500 after token rotation: %s", rec.Code, rec.Body.String())
	}

	requests := fake.recorded()
	if len(requests) != 2 {
		t.Fatalf("Relic API received %d requests, want 2", len(requests))
	}
	if requests[0].Authorization != "Bearer "+vector.ServiceToken {
		t.Errorf("first Authorization = %q", requests[0].Authorization)
	}
	if requests[1].Authorization != "Bearer rotated-token" {
		t.Errorf("second Authorization = %q", requests[1].Authorization)
	}
}

func TestMissingTokenFileReturnsConfigurationError(t *testing.T) {
	vector := loadTestVector(t)
	fake := newFakeRelicAPI(t, vector)
	handler := newTestHandler(
		t,
		fake.server.URL,
		tokenSource{file: filepath.Join(t.TempDir(), "missing")},
		tokenSource{},
		nil,
	)

	rec := doRequest(t, handler, http.MethodGet, "/v1/secrets?environment=production", "", nil)
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("got status %d, want 500", rec.Code)
	}
	errBody := decodeJSON[apiError](t, rec)
	if errBody.Code != "CONFIGURATION_ERROR" {
		t.Errorf("code = %q, want CONFIGURATION_ERROR", errBody.Code)
	}
	if len(fake.recorded()) != 0 {
		t.Fatal("Relic API should not be called when the token cannot be read")
	}
}

func TestHealthEndpoints(t *testing.T) {
	handler := newTestHandler(t, "http://127.0.0.1:1", tokenSource{value: "rsk_test"}, tokenSource{}, nil)

	for _, path := range []string{"/healthz", "/readyz"} {
		rec := doRequest(t, handler, http.MethodGet, path, "", nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s returned status %d, want 200", path, rec.Code)
		}
		body := decodeJSON[map[string]string](t, rec)
		if body["status"] != "ok" {
			t.Errorf("%s body = %#v, want status ok", path, body)
		}
	}
}
