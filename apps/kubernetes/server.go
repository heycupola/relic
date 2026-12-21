package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"strings"
	"time"
)

const maxRequestBodyBytes = 1 << 20 // 1 MiB

var validScopes = map[string]struct{}{
	"client": {},
	"server": {},
	"shared": {},
}

type apiError struct {
	Error string `json:"error"`
	Code  string `json:"code,omitempty"`
}

type secretQuery struct {
	EnvironmentName string
	FolderName      string
	Scope           string
	Scopes          []string
	Keys            []string
}

type secretRequestBody struct {
	EnvironmentName string   `json:"environmentName"`
	Environment     string   `json:"environment"`
	FolderName      string   `json:"folderName"`
	Folder          string   `json:"folder"`
	Scope           string   `json:"scope"`
	Scopes          []string `json:"scopes"`
	Keys            []string `json:"keys"`
}

type server struct {
	client *relicClient
	logger *slog.Logger
}

func newHandler(logger *slog.Logger, client *relicClient) http.Handler {
	s := &server{client: client, logger: logger}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", s.handleHealth)
	mux.HandleFunc("GET /readyz", s.handleHealth)
	mux.HandleFunc("GET /v1/secrets", s.handleGetSecrets)
	mux.HandleFunc("POST /v1/secrets", s.handlePostSecrets)
	return mux
}

func (s *server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *server) handleGetSecrets(w http.ResponseWriter, r *http.Request) {
	req, err := parseSecretQuery(r)
	if err != nil {
		s.logger.Warn("invalid secrets request", "method", r.Method, "error", err.Error())
		writeJSON(w, http.StatusBadRequest, apiError{Error: err.Error(), Code: "INVALID_REQUEST"})
		return
	}
	s.serveSecrets(w, r, req)
}

func (s *server) handlePostSecrets(w http.ResponseWriter, r *http.Request) {
	if contentType := r.Header.Get("Content-Type"); contentType != "" {
		mediaType, _, err := mime.ParseMediaType(contentType)
		if err != nil || mediaType != "application/json" {
			writeJSON(w, http.StatusUnsupportedMediaType, apiError{
				Error: "Content-Type must be application/json",
				Code:  "UNSUPPORTED_MEDIA_TYPE",
			})
			return
		}
	}

	var body secretRequestBody
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxRequestBodyBytes))
	if err := decoder.Decode(&body); err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			writeJSON(w, http.StatusRequestEntityTooLarge, apiError{
				Error: "request body is too large",
				Code:  "REQUEST_TOO_LARGE",
			})
			return
		}
		s.logger.Warn("invalid secrets request body", "error", err.Error())
		writeJSON(w, http.StatusBadRequest, apiError{Error: "invalid JSON body", Code: "INVALID_REQUEST"})
		return
	}
	if err := decoder.Decode(&struct{}{}); err != io.EOF {
		writeJSON(w, http.StatusBadRequest, apiError{Error: "request body must contain one JSON object", Code: "INVALID_REQUEST"})
		return
	}

	req := secretQuery{
		EnvironmentName: firstNonEmpty(body.EnvironmentName, body.Environment),
		FolderName:      firstNonEmpty(body.FolderName, body.Folder),
		Scope:           strings.TrimSpace(body.Scope),
		Scopes:          normalizeList(body.Scopes),
		Keys:            normalizeList(body.Keys),
	}
	if err := validateSecretQuery(req); err != nil {
		s.logger.Warn("invalid secrets request", "error", err.Error())
		writeJSON(w, http.StatusBadRequest, apiError{Error: err.Error(), Code: "INVALID_REQUEST"})
		return
	}
	s.serveSecrets(w, r, req)
}

func (s *server) serveSecrets(w http.ResponseWriter, r *http.Request, req secretQuery) {
	start := time.Now()
	values, err := s.client.fetchSecrets(r.Context(), exportRequest{
		EnvironmentName: req.EnvironmentName,
		FolderName:      req.FolderName,
		Scope:           req.Scope,
		Scopes:          req.Scopes,
		Keys:            req.Keys,
	})
	if err != nil {
		s.writeError(w, req, err)
		return
	}

	s.logger.Info(
		"served environment secrets",
		"environment", req.EnvironmentName,
		"count", len(values),
		"duration_ms", time.Since(start).Milliseconds(),
	)
	writeJSON(w, http.StatusOK, values)
}

func (s *server) writeError(w http.ResponseWriter, req secretQuery, err error) {
	var apiErr *relicAPIError
	if errors.As(err, &apiErr) {
		status := apiErr.Status
		switch status {
		case http.StatusBadRequest,
			http.StatusUnauthorized,
			http.StatusPaymentRequired,
			http.StatusForbidden,
			http.StatusNotFound,
			http.StatusConflict,
			http.StatusTooManyRequests:
		default:
			status = http.StatusBadGateway
		}
		code := apiErr.Code
		if code == "" {
			code = "RELIC_API_ERROR"
		}
		s.logger.Error(
			"relic api rejected export",
			"environment", req.EnvironmentName,
			"status", apiErr.Status,
			"code", apiErr.Code,
			"error", apiErr.Message,
		)
		writeJSON(w, status, apiError{Error: apiErr.Message, Code: code})
		return
	}

	var cfgErr *configurationError
	if errors.As(err, &cfgErr) {
		s.logger.Error("provider configuration error", "environment", req.EnvironmentName, "error", cfgErr.Error())
		writeJSON(w, http.StatusInternalServerError, apiError{
			Error: "provider is misconfigured",
			Code:  "CONFIGURATION_ERROR",
		})
		return
	}

	var decErr *decryptionError
	if errors.As(err, &decErr) {
		s.logger.Error("failed to decrypt Relic export", "environment", req.EnvironmentName, "error", decErr.Error())
		writeJSON(w, http.StatusInternalServerError, apiError{
			Error: "failed to decrypt Relic export",
			Code:  "DECRYPTION_FAILED",
		})
		return
	}

	var upErr *upstreamError
	if errors.As(err, &upErr) {
		s.logger.Error("Relic API request failed", "environment", req.EnvironmentName, "error", upErr.Error())
		writeJSON(w, http.StatusBadGateway, apiError{
			Error: "failed to fetch secrets from Relic",
			Code:  "UPSTREAM_ERROR",
		})
		return
	}

	s.logger.Error("unexpected error serving secrets", "environment", req.EnvironmentName, "error", err.Error())
	writeJSON(w, http.StatusInternalServerError, apiError{
		Error: "internal server error",
		Code:  "INTERNAL_ERROR",
	})
}

func parseSecretQuery(r *http.Request) (secretQuery, error) {
	query := r.URL.Query()
	req := secretQuery{
		EnvironmentName: firstNonEmpty(query.Get("environment"), query.Get("environmentName")),
		FolderName:      firstNonEmpty(query.Get("folder"), query.Get("folderName")),
		Scope:           strings.TrimSpace(query.Get("scope")),
		Scopes:          normalizeList(query["scopes"]),
		Keys:            normalizeList(query["keys"]),
	}
	if err := validateSecretQuery(req); err != nil {
		return secretQuery{}, err
	}
	return req, nil
}

func validateSecretQuery(req secretQuery) error {
	if req.EnvironmentName == "" {
		return errors.New("environment is required")
	}
	if len(req.EnvironmentName) > 255 {
		return errors.New("environment is too long")
	}
	if req.Scope != "" {
		if _, ok := validScopes[req.Scope]; !ok {
			return fmt.Errorf("invalid scope %q: expected client, server, or shared", req.Scope)
		}
	}
	for _, scope := range req.Scopes {
		if _, ok := validScopes[scope]; !ok {
			return fmt.Errorf("invalid scope %q: expected client, server, or shared", scope)
		}
	}
	return nil
}

func normalizeList(values []string) []string {
	var out []string
	seen := make(map[string]struct{})
	for _, value := range values {
		for _, part := range strings.Split(value, ",") {
			item := strings.TrimSpace(part)
			if item == "" {
				continue
			}
			if _, ok := seen[item]; ok {
				continue
			}
			seen[item] = struct{}{}
			out = append(out, item)
		}
	}
	return out
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if value != "" {
			return value
		}
	}
	return ""
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)

	encoder := json.NewEncoder(w)
	encoder.SetEscapeHTML(false)
	_ = encoder.Encode(payload)
}
