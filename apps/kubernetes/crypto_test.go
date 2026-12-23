package main

import (
	"encoding/base64"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type testVector struct {
	Description         string `json:"description"`
	ServiceToken        string `json:"serviceToken"`
	PublicKey           string `json:"publicKey"`
	Salt                string `json:"salt"`
	EncryptedPrivateKey string `json:"encryptedPrivateKey"`
	EncryptedProjectKey string `json:"encryptedProjectKey"`
	Secrets             []struct {
		Key            string `json:"key"`
		EncryptedValue string `json:"encryptedValue"`
		ExpectedValue  string `json:"expectedValue"`
	} `json:"secrets"`
}

func loadTestVector(t *testing.T) testVector {
	t.Helper()

	data, err := os.ReadFile(filepath.Join("testdata", "test-vector.json"))
	if err != nil {
		t.Fatalf("read test vector: %v", err)
	}
	var vector testVector
	if err := json.Unmarshal(data, &vector); err != nil {
		t.Fatalf("decode test vector: %v", err)
	}
	if vector.ServiceToken == "" || vector.Salt == "" || vector.EncryptedPrivateKey == "" || vector.EncryptedProjectKey == "" {
		t.Fatal("test vector is missing crypto fields")
	}
	if len(vector.Secrets) == 0 {
		t.Fatal("test vector has no secrets")
	}
	return vector
}

func vectorExport(vector testVector) serviceAccountExport {
	secrets := make([]exportedSecret, 0, len(vector.Secrets))
	for _, secret := range vector.Secrets {
		secrets = append(secrets, exportedSecret{
			Key:            secret.Key,
			EncryptedValue: secret.EncryptedValue,
			Scope:          "server",
			ValueType:      "string",
		})
	}
	return serviceAccountExport{
		Secrets:             secrets,
		Count:               len(secrets),
		EnvironmentID:       "environment_test",
		EncryptedProjectKey: vector.EncryptedProjectKey,
		EncryptedPrivateKey: vector.EncryptedPrivateKey,
		Salt:                vector.Salt,
	}
}

func expectedSecretMap(vector testVector) map[string]string {
	expected := make(map[string]string, len(vector.Secrets))
	for _, secret := range vector.Secrets {
		expected[secret.Key] = secret.ExpectedValue
	}
	return expected
}

func TestDecryptExportMatchesPackagesCryptoVector(t *testing.T) {
	vector := loadTestVector(t)
	export := vectorExport(vector)

	got, err := decryptExport(vector.ServiceToken, &export)
	if err != nil {
		t.Fatalf("decryptExport returned an error: %v", err)
	}

	expected := expectedSecretMap(vector)
	if len(got) != len(expected) {
		t.Fatalf("got %d secrets, want %d", len(got), len(expected))
	}
	for key, want := range expected {
		if got[key] != want {
			t.Errorf("secret %q decrypted to %q, want %q", key, got[key], want)
		}
	}
}

func TestDecryptExportRejectsWrongToken(t *testing.T) {
	vector := loadTestVector(t)
	export := vectorExport(vector)

	_, err := decryptExport("rsk_wrong_token", &export)
	if err == nil {
		t.Fatal("expected an error for a wrong service token")
	}
	for _, secret := range vector.Secrets {
		if strings.Contains(err.Error(), secret.ExpectedValue) {
			t.Fatalf("error message leaked plaintext for %q", secret.Key)
		}
	}
}

func TestDecryptExportRejectsTamperedCiphertext(t *testing.T) {
	vector := loadTestVector(t)
	export := vectorExport(vector)

	raw, err := base64.StdEncoding.DecodeString(export.Secrets[0].EncryptedValue)
	if err != nil {
		t.Fatalf("decode ciphertext: %v", err)
	}
	raw[len(raw)-1] ^= 0x01
	export.Secrets[0].EncryptedValue = base64.StdEncoding.EncodeToString(raw)

	_, err = decryptExport(vector.ServiceToken, &export)
	if err == nil {
		t.Fatal("expected an error for a tampered ciphertext")
	}
	if !strings.Contains(err.Error(), export.Secrets[0].Key) {
		t.Errorf("error should name the secret that failed, got: %v", err)
	}
	for _, secret := range vector.Secrets {
		if strings.Contains(err.Error(), secret.ExpectedValue) {
			t.Fatalf("error message leaked plaintext for %q", secret.Key)
		}
	}
}

func TestDecryptExportEmptyEnvironment(t *testing.T) {
	vector := loadTestVector(t)
	export := vectorExport(vector)
	export.Secrets = nil

	got, err := decryptExport(vector.ServiceToken, &export)
	if err != nil {
		t.Fatalf("decryptExport returned an error: %v", err)
	}
	if len(got) != 0 {
		t.Fatalf("got %d secrets, want 0", len(got))
	}
}

func TestDecryptExportRejectsShortCiphertext(t *testing.T) {
	vector := loadTestVector(t)
	export := vectorExport(vector)
	export.Secrets[0].EncryptedValue = base64.StdEncoding.EncodeToString([]byte("too-short"))

	if _, err := decryptExport(vector.ServiceToken, &export); err == nil {
		t.Fatal("expected an error for a short ciphertext")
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
		export := serviceAccountExport{EnvironmentID: secret.EnvironmentID, FolderID: secret.FolderID}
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
