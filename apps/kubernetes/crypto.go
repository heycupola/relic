package main

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"strings"
)

const (
	aesKeySize      = 32
	ivSize          = 12
	serviceKeyInfo  = "relic-service-account"
	minCiphertextSz = ivSize + 1
)

// decodeBase64 decodes a standard base64 value from a Relic API response.
func decodeBase64(name, value string) ([]byte, error) {
	if value == "" {
		return nil, fmt.Errorf("%s must not be empty", name)
	}
	decoded, err := base64.StdEncoding.DecodeString(value)
	if err != nil {
		return nil, fmt.Errorf("%s is not valid base64", name)
	}
	return decoded, nil
}

// deriveServiceAccountKey mirrors deriveKeyFromToken in packages/crypto:
// HKDF-SHA256 over the service token, the stored salt, and the fixed
// "relic-service-account" info string, producing a 256-bit AES key.
func deriveServiceAccountKey(token, salt string) ([]byte, error) {
	if token == "" {
		return nil, errors.New("service token must not be empty")
	}
	saltBytes, err := decodeBase64("salt", salt)
	if err != nil {
		return nil, err
	}

	key, err := hkdf.Key(sha256.New, []byte(token), saltBytes, serviceKeyInfo, aesKeySize)
	if err != nil {
		return nil, fmt.Errorf("derive service account key: %w", err)
	}
	return key, nil
}

// openAESGCM decrypts a base64 value whose first 12 bytes are the IV,
// matching encryptWithAES/decryptWithAES in packages/crypto.
func openAESGCM(key []byte, encrypted string, additionalData []byte) ([]byte, error) {
	combined, err := decodeBase64("ciphertext", encrypted)
	if err != nil {
		return nil, err
	}
	if len(combined) < minCiphertextSz {
		return nil, fmt.Errorf(
			"ciphertext is too short: expected at least %d bytes, got %d",
			minCiphertextSz,
			len(combined),
		)
	}

	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, fmt.Errorf("create AES cipher: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, fmt.Errorf("create AES-GCM cipher: %w", err)
	}

	iv := combined[:ivSize]
	ciphertext := combined[ivSize:]
	plaintext, err := gcm.Open(nil, iv, ciphertext, additionalData)
	if err != nil {
		return nil, errors.New("AES-GCM authentication failed")
	}
	return plaintext, nil
}

// decryptServiceAccountPrivateKey unwraps the service account's RSA private
// key using the service token and salt returned by the Relic API.
func decryptServiceAccountPrivateKey(encryptedPrivateKey, token, salt string) (*rsa.PrivateKey, error) {
	derivedKey, err := deriveServiceAccountKey(token, salt)
	if err != nil {
		return nil, err
	}

	plaintext, err := openAESGCM(derivedKey, encryptedPrivateKey, nil)
	if err != nil {
		return nil, fmt.Errorf("decrypt service account private key: %w", err)
	}

	// packages/crypto encrypts the base64-encoded PKCS#8 private key.
	pkcs8, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(plaintext)))
	if err != nil {
		return nil, errors.New("service account private key is not valid base64")
	}
	parsed, err := x509.ParsePKCS8PrivateKey(pkcs8)
	if err != nil {
		return nil, fmt.Errorf("parse service account private key: %w", err)
	}
	privateKey, ok := parsed.(*rsa.PrivateKey)
	if !ok {
		return nil, errors.New("service account private key is not RSA")
	}
	return privateKey, nil
}

// unwrapProjectKey unwraps the AES-256-GCM project key with RSA-OAEP-SHA256.
func unwrapProjectKey(encryptedProjectKey string, privateKey *rsa.PrivateKey) ([]byte, error) {
	wrapped, err := decodeBase64("encrypted project key", encryptedProjectKey)
	if err != nil {
		return nil, err
	}

	projectKey, err := rsa.DecryptOAEP(sha256.New(), rand.Reader, privateKey, wrapped, nil)
	if err != nil {
		return nil, errors.New("unwrap project key: RSA-OAEP decryption failed")
	}
	if len(projectKey) != aesKeySize {
		return nil, fmt.Errorf("unwrapped project key has unexpected length %d", len(projectKey))
	}
	return projectKey, nil
}

// boundSecretPrefix marks a value that is bound to its location. A colon never
// occurs in base64.
const (
	boundSecretPrefix  = "v2:"
	boundSecretContext = "relic-secret-v2"
)

// secretLocation is where a secret lives. FolderID is empty at the environment
// root.
type secretLocation struct {
	EnvironmentID string
	FolderID      string
	Key           string
}

// additionalData matches secretAdditionalData in packages/crypto: context,
// environment ID, folder ID and key, each after its byte length as a
// big-endian uint32.
func (l secretLocation) additionalData() ([]byte, error) {
	if l.EnvironmentID == "" || l.Key == "" {
		return nil, errors.New("secret is bound to its location, but its environment is unknown")
	}
	var data []byte
	for _, field := range []string{boundSecretContext, l.EnvironmentID, l.FolderID, l.Key} {
		data = binary.BigEndian.AppendUint32(data, uint32(len(field)))
		data = append(data, field...)
	}
	return data, nil
}

// decryptSecretValue decrypts one secret value with the project key. A bound
// value only decrypts at the location it was encrypted for.
func decryptSecretValue(projectKey []byte, encryptedValue string, location secretLocation) (string, error) {
	encoded, bound := strings.CutPrefix(encryptedValue, boundSecretPrefix)
	var additionalData []byte
	if bound {
		var err error
		if additionalData, err = location.additionalData(); err != nil {
			return "", err
		}
	}
	plaintext, err := openAESGCM(projectKey, encoded, additionalData)
	if err != nil {
		return "", err
	}
	return string(plaintext), nil
}

// decryptExport decrypts every secret in a Relic service account export.
// Any failure aborts the whole export so External Secrets never syncs a
// partial environment.
func decryptExport(token string, export *serviceAccountExport) (map[string]string, error) {
	privateKey, err := decryptServiceAccountPrivateKey(
		export.EncryptedPrivateKey,
		token,
		export.Salt,
	)
	if err != nil {
		return nil, err
	}

	projectKey, err := unwrapProjectKey(export.EncryptedProjectKey, privateKey)
	if err != nil {
		return nil, err
	}

	values := make(map[string]string, len(export.Secrets))
	for _, secret := range export.Secrets {
		if secret.Key == "" {
			return nil, errors.New("export contains a secret with an empty key")
		}
		value, err := decryptSecretValue(projectKey, secret.EncryptedValue, export.location(secret.Key))
		if err != nil {
			return nil, fmt.Errorf("decrypt secret %q: %w", secret.Key, err)
		}
		values[secret.Key] = value
	}
	return values, nil
}
