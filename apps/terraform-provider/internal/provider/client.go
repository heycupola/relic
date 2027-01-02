package provider

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

const (
	requestTimeout    = 30 * time.Second
	maxResponseBytes  = 64 << 20
	maxErrorBodyBytes = 64 << 10
)

// Client talks to the Relic service account export endpoint.
type Client struct {
	endpoint  string
	token     string
	oidcToken string
	http      *http.Client
}

// ExportRequest mirrors the body accepted by /api/sa/secrets/export.
type ExportRequest struct {
	EnvironmentName string `json:"environmentName"`
	FolderName      string `json:"folderName,omitempty"`
	Scope           string `json:"scope,omitempty"`
}

// consumer tells Relic what reads the keys, for the record of which app uses which key.
type consumer struct {
	Kind string `json:"kind"`
}

// EncryptedSecret is one encrypted secret returned by the backend.
type EncryptedSecret struct {
	ID             string `json:"id"`
	Key            string `json:"key"`
	EncryptedValue string `json:"encryptedValue"`
	Scope          string `json:"scope"`
	ValueType      string `json:"valueType"`
}

// ExportResponse is the encrypted export payload returned by the backend.
type ExportResponse struct {
	Secrets             []EncryptedSecret `json:"secrets"`
	Count               int               `json:"count"`
	EnvironmentID       string            `json:"environmentId"`
	FolderID            *string           `json:"folderId"`
	EncryptedProjectKey string            `json:"encryptedProjectKey"`
	EncryptedPrivateKey string            `json:"encryptedPrivateKey"`
	Salt                string            `json:"salt"`
}

func (r *ExportResponse) location(key string) secretLocation {
	location := secretLocation{EnvironmentID: r.EnvironmentID, Key: key}
	if r.FolderID != nil {
		location.FolderID = *r.FolderID
	}
	return location
}

type apiError struct {
	Error string `json:"error"`
	Code  string `json:"code"`
}

// NewClient creates a Relic API client.
func NewClient(endpoint, token, oidcToken string) *Client {
	return &Client{
		endpoint:  strings.TrimRight(endpoint, "/"),
		token:     token,
		oidcToken: oidcToken,
		http:      &http.Client{Timeout: requestTimeout},
	}
}

// ExportSecrets fetches encrypted secrets for an environment. Plaintext never crosses the wire.
func (c *Client) ExportSecrets(ctx context.Context, req ExportRequest) (*ExportResponse, error) {
	body, err := json.Marshal(struct {
		ExportRequest
		Consumer consumer `json:"consumer"`
	}{req, consumer{Kind: "terraform"}})
	if err != nil {
		return nil, fmt.Errorf("encode export request: %w", err)
	}

	httpReq, err := http.NewRequestWithContext(
		ctx,
		http.MethodPost,
		c.endpoint+"/api/sa/secrets/export",
		bytes.NewReader(body),
	)
	if err != nil {
		return nil, fmt.Errorf("create export request: %w", err)
	}
	httpReq.Header.Set("Authorization", "Bearer "+c.token)
	httpReq.Header.Set("Content-Type", "application/json")
	if c.oidcToken != "" {
		httpReq.Header.Set("X-Oidc-Token", c.oidcToken)
	}

	resp, err := c.http.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("request Relic secrets: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return nil, responseError(resp)
	}

	var result ExportResponse
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxResponseBytes)).Decode(&result); err != nil {
		return nil, fmt.Errorf("decode Relic response: %w", err)
	}
	return &result, nil
}

func responseError(resp *http.Response) error {
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, maxErrorBodyBytes))

	var parsed apiError
	if err := json.Unmarshal(raw, &parsed); err == nil && parsed.Error != "" {
		if parsed.Code != "" {
			return fmt.Errorf("Relic API returned %d (%s): %s", resp.StatusCode, parsed.Code, parsed.Error)
		}
		return fmt.Errorf("Relic API returned %d: %s", resp.StatusCode, parsed.Error)
	}

	if text := strings.TrimSpace(string(raw)); text != "" {
		return fmt.Errorf("Relic API returned %d: %s", resp.StatusCode, text)
	}
	return fmt.Errorf("Relic API returned %d", resp.StatusCode)
}
