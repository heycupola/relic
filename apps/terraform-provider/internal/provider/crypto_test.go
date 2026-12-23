package provider

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"os"
	"testing"
)

type cryptoVectorSecret struct {
	Key            string `json:"key"`
	Plaintext      string `json:"plaintext"`
	EncryptedValue string `json:"encryptedValue"`
	Scope          string `json:"scope"`
	ValueType      string `json:"valueType"`
}

type cryptoVector struct {
	Description         string               `json:"description"`
	ServiceToken        string               `json:"serviceToken"`
	Salt                string               `json:"salt"`
	PublicKey           string               `json:"publicKey"`
	EncryptedPrivateKey string               `json:"encryptedPrivateKey"`
	EncryptedProjectKey string               `json:"encryptedProjectKey"`
	ProjectKey          string               `json:"projectKey"`
	Secrets             []cryptoVectorSecret `json:"secrets"`
}

func loadCryptoVector(t *testing.T) cryptoVector {
	t.Helper()

	raw, err := os.ReadFile("testdata/crypto-vector.json")
	if err != nil {
		t.Fatalf("read crypto vector: %v", err)
	}

	var vector cryptoVector
	if err := json.Unmarshal(raw, &vector); err != nil {
		t.Fatalf("parse crypto vector: %v", err)
	}
	if vector.ServiceToken == "" || vector.Salt == "" || vector.EncryptedPrivateKey == "" ||
		vector.EncryptedProjectKey == "" || vector.ProjectKey == "" {
		t.Fatal("crypto vector is missing required fields")
	}
	if len(vector.Secrets) == 0 {
		t.Fatal("crypto vector has no secrets")
	}
	return vector
}

// TestDecryptMatchesPackagesCryptoVector decrypts the committed vector generated
// by packages/crypto (see scripts/generate-test-vector.ts). Matching project key
// bytes and plaintext values prove the Go implementation is wire-compatible.
func TestDecryptMatchesPackagesCryptoVector(t *testing.T) {
	vector := loadCryptoVector(t)

	projectKey, err := unwrapProjectKey(
		vector.EncryptedProjectKey,
		vector.EncryptedPrivateKey,
		vector.ServiceToken,
		vector.Salt,
	)
	if err != nil {
		t.Fatalf("unwrap project key: %v", err)
	}

	if got := base64.StdEncoding.EncodeToString(projectKey); got != vector.ProjectKey {
		t.Fatalf("unwrapped project key = %q, want %q", got, vector.ProjectKey)
	}

	for _, secret := range vector.Secrets {
		if secret.EncryptedValue == secret.Plaintext {
			t.Fatalf("secret %q is stored unencrypted in the vector", secret.Key)
		}

		got, err := decryptSecretValue(projectKey, secret.EncryptedValue, secretLocation{Key: secret.Key})
		if err != nil {
			t.Fatalf("decrypt secret %q: %v", secret.Key, err)
		}
		if got != secret.Plaintext {
			t.Fatalf(
				"decrypted secret %q does not match plaintext (got %d bytes, want %d bytes)",
				secret.Key,
				len(got),
				len(secret.Plaintext),
			)
		}
	}
}

func TestUnwrapProjectKeyRejectsWrongToken(t *testing.T) {
	vector := loadCryptoVector(t)

	if _, err := unwrapProjectKey(
		vector.EncryptedProjectKey,
		vector.EncryptedPrivateKey,
		"rsk_wrong_token",
		vector.Salt,
	); err == nil {
		t.Fatal("expected decryption to fail with the wrong service token")
	}
}

func TestDecryptSecretValueRejectsTamperedCiphertext(t *testing.T) {
	vector := loadCryptoVector(t)

	projectKey, err := unwrapProjectKey(
		vector.EncryptedProjectKey,
		vector.EncryptedPrivateKey,
		vector.ServiceToken,
		vector.Salt,
	)
	if err != nil {
		t.Fatalf("unwrap project key: %v", err)
	}

	combined, err := base64.StdEncoding.DecodeString(vector.Secrets[0].EncryptedValue)
	if err != nil {
		t.Fatalf("decode encrypted value: %v", err)
	}
	combined[len(combined)-1] ^= 0xff

	if _, err := decryptSecretValue(projectKey, base64.StdEncoding.EncodeToString(combined), secretLocation{Key: vector.Secrets[0].Key}); err == nil {
		t.Fatal("expected decryption to fail for a tampered ciphertext")
	}
}

func TestDeriveServiceAccountKey(t *testing.T) {
	token := "rsk_" + "0123456789abcdef"
	salt := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{0x42}, 16))
	otherSalt := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{0x43}, 16))

	first, err := deriveServiceAccountKey(token, salt)
	if err != nil {
		t.Fatalf("derive key: %v", err)
	}
	second, err := deriveServiceAccountKey(token, salt)
	if err != nil {
		t.Fatalf("derive key again: %v", err)
	}
	if !bytes.Equal(first, second) {
		t.Fatal("same token and salt produced different keys")
	}
	if len(first) != aesKeyLength {
		t.Fatalf("derived key length = %d, want %d", len(first), aesKeyLength)
	}

	otherToken, err := deriveServiceAccountKey(token+"x", salt)
	if err != nil {
		t.Fatalf("derive key with other token: %v", err)
	}
	if bytes.Equal(first, otherToken) {
		t.Fatal("different tokens produced the same key")
	}

	withOtherSalt, err := deriveServiceAccountKey(token, otherSalt)
	if err != nil {
		t.Fatalf("derive key with other salt: %v", err)
	}
	if bytes.Equal(first, withOtherSalt) {
		t.Fatal("different salts produced the same key")
	}
}

func TestCryptoRejectsInvalidInput(t *testing.T) {
	validKey := make([]byte, aesKeyLength)
	shortCiphertext := base64.StdEncoding.EncodeToString(make([]byte, gcmNonceLength+gcmTagLength-1))

	tests := []struct {
		name string
		run  func() error
	}{
		{
			name: "empty token",
			run: func() error {
				_, err := deriveServiceAccountKey("", base64.StdEncoding.EncodeToString(make([]byte, 16)))
				return err
			},
		},
		{
			name: "empty salt",
			run: func() error {
				_, err := deriveServiceAccountKey("rsk_token", "")
				return err
			},
		},
		{
			name: "invalid salt base64",
			run: func() error {
				_, err := deriveServiceAccountKey("rsk_token", "not base64!")
				return err
			},
		},
		{
			name: "wrong AES key length",
			run: func() error {
				_, err := decryptAESGCM(make([]byte, 16), shortCiphertext, "test", nil)
				return err
			},
		},
		{
			name: "empty ciphertext",
			run: func() error {
				_, err := decryptAESGCM(validKey, "", "test", nil)
				return err
			},
		},
		{
			name: "invalid ciphertext base64",
			run: func() error {
				_, err := decryptAESGCM(validKey, "not base64!", "test", nil)
				return err
			},
		},
		{
			name: "short ciphertext",
			run: func() error {
				_, err := decryptAESGCM(validKey, shortCiphertext, "test", nil)
				return err
			},
		},
		{
			name: "empty encrypted private key",
			run: func() error {
				_, err := unwrapProjectKey("encrypted-project-key", "", "rsk_token", "c2FsdA==")
				return err
			},
		},
		{
			name: "empty encrypted project key",
			run: func() error {
				_, err := unwrapProjectKey("", "encrypted-private-key", "rsk_token", "c2FsdA==")
				return err
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if err := tt.run(); err == nil {
				t.Fatal("expected an error")
			}
		})
	}
}

func TestDecryptSecretValueBoundToLocation(t *testing.T) {
	raw, err := os.ReadFile("testdata/bound-secret-vector.json")
	if err != nil {
		t.Fatalf("read bound secret vector: %v", err)
	}
	var vector struct {
		ProjectKey string `json:"projectKey"`
		Secrets    []struct {
			EnvironmentID  string  `json:"environmentId"`
			FolderID       *string `json:"folderId"`
			Key            string  `json:"key"`
			Plaintext      string  `json:"plaintext"`
			EncryptedValue string  `json:"encryptedValue"`
		} `json:"secrets"`
	}
	if err := json.Unmarshal(raw, &vector); err != nil {
		t.Fatalf("parse bound secret vector: %v", err)
	}
	projectKey, err := base64.StdEncoding.DecodeString(vector.ProjectKey)
	if err != nil {
		t.Fatalf("decode project key: %v", err)
	}
	if len(vector.Secrets) == 0 {
		t.Fatal("bound secret vector has no secrets")
	}

	for _, secret := range vector.Secrets {
		export := ExportResponse{EnvironmentID: secret.EnvironmentID, FolderID: secret.FolderID}
		location := export.location(secret.Key)
		got, err := decryptSecretValue(projectKey, secret.EncryptedValue, location)
		if err != nil {
			t.Fatalf("decrypt bound secret %q: %v", secret.Key, err)
		}
		if got != secret.Plaintext {
			t.Fatalf("bound secret %q does not match its plaintext", secret.Key)
		}

		for name, moved := range map[string]secretLocation{
			"key":         {EnvironmentID: location.EnvironmentID, FolderID: location.FolderID, Key: "OTHER"},
			"environment": {EnvironmentID: "env_other", FolderID: location.FolderID, Key: location.Key},
			"folder":      {EnvironmentID: location.EnvironmentID, FolderID: "folder_other", Key: location.Key},
			"unknown":     {Key: location.Key},
		} {
			if _, err := decryptSecretValue(projectKey, secret.EncryptedValue, moved); err == nil {
				t.Errorf("secret %q decrypted with a different %s", secret.Key, name)
			}
		}
	}
}
