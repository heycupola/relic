// Command mock-relic serves a Relic service account export endpoint backed by
// apps/kubernetes/testdata/test-vector.json. The kind smoke test uses it to
// exercise the full External Secrets Operator -> provider -> Relic API flow
// without a real Relic account.
package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"strings"
)

type vectorSecret struct {
	Key            string `json:"key"`
	EncryptedValue string `json:"encryptedValue"`
}

type vector struct {
	ServiceToken        string         `json:"serviceToken"`
	Salt                string         `json:"salt"`
	EncryptedPrivateKey string         `json:"encryptedPrivateKey"`
	EncryptedProjectKey string         `json:"encryptedProjectKey"`
	Secrets             []vectorSecret `json:"secrets"`
}

type exportRequest struct {
	EnvironmentName string   `json:"environmentName"`
	FolderName      string   `json:"folderName"`
	Scope           string   `json:"scope"`
	Keys            []string `json:"keys"`
}

type exportSecret struct {
	ID             string `json:"id"`
	Key            string `json:"key"`
	EncryptedValue string `json:"encryptedValue"`
	Scope          string `json:"scope"`
	ValueType      string `json:"valueType"`
}

type exportResponse struct {
	Secrets             []exportSecret `json:"secrets"`
	Count               int            `json:"count"`
	EnvironmentID       string         `json:"environmentId"`
	FolderID            *string        `json:"folderId"`
	EncryptedProjectKey string         `json:"encryptedProjectKey"`
	EncryptedPrivateKey string         `json:"encryptedPrivateKey"`
	Salt                string         `json:"salt"`
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func main() {
	path := os.Getenv("VECTOR_PATH")
	if path == "" {
		path = "/test-vector.json"
	}
	data, err := os.ReadFile(path)
	if err != nil {
		log.Fatalf("read vector: %v", err)
	}
	var v vector
	if err := json.Unmarshal(data, &v); err != nil {
		log.Fatalf("decode vector: %v", err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("POST /api/sa/secrets/export", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+v.ServiceToken {
			writeJSON(w, http.StatusUnauthorized, map[string]string{
				"error": "Invalid service token",
				"code":  "UNAUTHORIZED",
			})
			return
		}

		var req exportRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{
				"error": "Invalid JSON body",
				"code":  "INVALID_ARGUMENTS",
			})
			return
		}
		if req.EnvironmentName == "missing" {
			writeJSON(w, http.StatusNotFound, map[string]string{
				"error": "Environment not found",
				"code":  "ENVIRONMENT_NOT_FOUND",
			})
			return
		}

		allowed := map[string]bool{}
		for _, key := range req.Keys {
			allowed[strings.TrimSpace(key)] = true
		}
		secrets := make([]exportSecret, 0, len(v.Secrets))
		for i, secret := range v.Secrets {
			if len(allowed) > 0 && !allowed[secret.Key] {
				continue
			}
			if req.Scope != "" && req.Scope != "server" {
				continue
			}
			secrets = append(secrets, exportSecret{
				ID:             fmt.Sprintf("secret_%d", i),
				Key:            secret.Key,
				EncryptedValue: secret.EncryptedValue,
				Scope:          "server",
				ValueType:      "string",
			})
		}

		log.Printf(
			"export environment=%s folder=%s scope=%s keys=%d count=%d",
			req.EnvironmentName,
			req.FolderName,
			req.Scope,
			len(req.Keys),
			len(secrets),
		)
		writeJSON(w, http.StatusOK, exportResponse{
			Secrets:             secrets,
			Count:               len(secrets),
			EnvironmentID:       "environment_e2e",
			EncryptedProjectKey: v.EncryptedProjectKey,
			EncryptedPrivateKey: v.EncryptedPrivateKey,
			Salt:                v.Salt,
		})
	})

	addr := os.Getenv("LISTEN_ADDR")
	if addr == "" {
		addr = ":8080"
	}
	log.Printf("mock relic api listening on %s", addr)
	log.Fatal(http.ListenAndServe(addr, mux))
}
