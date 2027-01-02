package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
)

const maxAPIResponseBytes = 16 << 20 // 16 MiB

// tokenSource resolves a credential from a literal value or a file. Files are
// read on every request so Kubernetes secret and projected-token rotation is
// picked up without restarting the pod.
type tokenSource struct {
	value string
	file  string
}

func (s tokenSource) configured() bool {
	return s.value != "" || s.file != ""
}

func (s tokenSource) resolve() (string, error) {
	if s.file != "" {
		data, err := os.ReadFile(s.file)
		if err != nil {
			return "", fmt.Errorf("read token file %q: %w", s.file, err)
		}
		token := strings.TrimSpace(string(data))
		if token == "" {
			return "", fmt.Errorf("token file %q is empty", s.file)
		}
		return token, nil
	}
	if s.value == "" {
		return "", errors.New("token is not configured")
	}
	return s.value, nil
}

type exportRequest struct {
	EnvironmentName string   `json:"environmentName"`
	FolderName      string   `json:"folderName,omitempty"`
	Scope           string   `json:"scope,omitempty"`
	Scopes          []string `json:"scopes,omitempty"`
	Keys            []string `json:"keys,omitempty"`
}

// consumer tells Relic what reads the keys, for the record of which app uses which key.
type consumer struct {
	Kind string `json:"kind"`
}

type exportedSecret struct {
	ID             string `json:"id"`
	Key            string `json:"key"`
	EncryptedValue string `json:"encryptedValue"`
	Scope          string `json:"scope"`
	ValueType      string `json:"valueType"`
}

type serviceAccountExport struct {
	Secrets             []exportedSecret `json:"secrets"`
	Count               int              `json:"count"`
	EnvironmentID       string           `json:"environmentId"`
	FolderID            *string          `json:"folderId"`
	EncryptedProjectKey string           `json:"encryptedProjectKey"`
	EncryptedPrivateKey string           `json:"encryptedPrivateKey"`
	Salt                string           `json:"salt"`
}

func (e *serviceAccountExport) location(key string) secretLocation {
	location := secretLocation{EnvironmentID: e.EnvironmentID, Key: key}
	if e.FolderID != nil {
		location.FolderID = *e.FolderID
	}
	return location
}

// relicAPIError preserves the status, code, and safe message from the Relic
// API so the HTTP handler can surface a useful error to External Secrets.
type relicAPIError struct {
	Status  int
	Code    string
	Message string
}

func (e *relicAPIError) Error() string {
	if e.Code != "" {
		return fmt.Sprintf("Relic API returned %d (%s): %s", e.Status, e.Code, e.Message)
	}
	return fmt.Sprintf("Relic API returned %d: %s", e.Status, e.Message)
}

// configurationError is a problem with the provider's own configuration, such
// as a missing service token file.
type configurationError struct {
	err error
}

func (e *configurationError) Error() string { return e.err.Error() }
func (e *configurationError) Unwrap() error { return e.err }

// upstreamError is a transport or decoding failure talking to the Relic API.
type upstreamError struct {
	err error
}

func (e *upstreamError) Error() string { return e.err.Error() }
func (e *upstreamError) Unwrap() error { return e.err }

// decryptionError means the Relic API returned data the provider could not
// decrypt. The wrapped error never includes plaintext or ciphertext.
type decryptionError struct {
	err error
}

func (e *decryptionError) Error() string { return e.err.Error() }
func (e *decryptionError) Unwrap() error { return e.err }

type relicClient struct {
	baseURL      string
	serviceToken tokenSource
	oidcToken    tokenSource
	httpClient   *http.Client
}

func newRelicClient(baseURL string, serviceToken, oidcToken tokenSource, httpClient *http.Client) *relicClient {
	return &relicClient{
		baseURL:      strings.TrimRight(baseURL, "/"),
		serviceToken: serviceToken,
		oidcToken:    oidcToken,
		httpClient:   httpClient,
	}
}

// fetchSecrets exports an environment from Relic and decrypts it in memory.
func (c *relicClient) fetchSecrets(ctx context.Context, req exportRequest) (map[string]string, error) {
	serviceToken, err := c.serviceToken.resolve()
	if err != nil {
		return nil, &configurationError{fmt.Errorf("resolve service token: %w", err)}
	}

	export, err := c.export(ctx, req, serviceToken)
	if err != nil {
		return nil, err
	}

	values, err := decryptExport(serviceToken, export)
	if err != nil {
		return nil, &decryptionError{err}
	}
	return values, nil
}

func (c *relicClient) export(ctx context.Context, req exportRequest, serviceToken string) (*serviceAccountExport, error) {
	body, err := json.Marshal(struct {
		exportRequest
		Consumer consumer `json:"consumer"`
	}{req, consumer{Kind: "kubernetes"}})
	if err != nil {
		return nil, fmt.Errorf("encode Relic API request: %w", err)
	}

	httpReq, err := http.NewRequestWithContext(
		ctx,
		http.MethodPost,
		c.baseURL+"/api/sa/secrets/export",
		bytes.NewReader(body),
	)
	if err != nil {
		return nil, fmt.Errorf("create Relic API request: %w", err)
	}
	httpReq.Header.Set("Authorization", "Bearer "+serviceToken)
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Accept", "application/json")

	if c.oidcToken.configured() {
		oidcToken, err := c.oidcToken.resolve()
		if err != nil {
			return nil, &configurationError{fmt.Errorf("resolve OIDC token: %w", err)}
		}
		httpReq.Header.Set("X-Oidc-Token", oidcToken)
	}

	resp, err := c.httpClient.Do(httpReq)
	if err != nil {
		return nil, &upstreamError{fmt.Errorf("call Relic API: %w", err)}
	}
	defer resp.Body.Close()

	data, err := io.ReadAll(io.LimitReader(resp.Body, maxAPIResponseBytes+1))
	if err != nil {
		return nil, &upstreamError{fmt.Errorf("read Relic API response: %w", err)}
	}
	if len(data) > maxAPIResponseBytes {
		return nil, &upstreamError{errors.New("Relic API response exceeds size limit")}
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		var apiErr struct {
			Error string `json:"error"`
			Code  string `json:"code"`
		}
		_ = json.Unmarshal(data, &apiErr)
		message := apiErr.Error
		if message == "" {
			message = http.StatusText(resp.StatusCode)
		}
		return nil, &relicAPIError{
			Status:  resp.StatusCode,
			Code:    apiErr.Code,
			Message: message,
		}
	}

	var export serviceAccountExport
	if err := json.Unmarshal(data, &export); err != nil {
		return nil, &upstreamError{fmt.Errorf("decode Relic API response: %w", err)}
	}
	if export.EncryptedPrivateKey == "" || export.EncryptedProjectKey == "" || export.Salt == "" {
		return nil, &upstreamError{errors.New("Relic API response is missing encryption metadata")}
	}
	return &export, nil
}
