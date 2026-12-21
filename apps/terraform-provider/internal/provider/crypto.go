package provider

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"errors"
	"fmt"
)

const (
	aesKeyLength           = 32
	gcmNonceLength         = 12
	gcmTagLength           = 16
	serviceAccountHKDFInfo = "relic-service-account"
)

// deriveServiceAccountKey matches packages/crypto deriveKeyFromToken:
// HKDF-SHA256 over the raw token bytes, base64-decoded salt, and the
// "relic-service-account" info string.
func deriveServiceAccountKey(token, salt string) ([]byte, error) {
	if token == "" {
		return nil, errors.New("service token is empty")
	}
	if salt == "" {
		return nil, errors.New("service account salt is empty")
	}

	saltBytes, err := base64.StdEncoding.DecodeString(salt)
	if err != nil {
		return nil, fmt.Errorf("decode service account salt: %w", err)
	}

	key, err := hkdf.Key(sha256.New, []byte(token), saltBytes, serviceAccountHKDFInfo, aesKeyLength)
	if err != nil {
		return nil, fmt.Errorf("derive service account key: %w", err)
	}
	return key, nil
}

// decryptAESGCM matches packages/crypto decryptWithAES: base64-encoded
// 12-byte IV followed by AES-256-GCM ciphertext and its 16-byte tag.
func decryptAESGCM(key []byte, encoded, what string) ([]byte, error) {
	if len(key) != aesKeyLength {
		return nil, fmt.Errorf("%s: AES key must be %d bytes, got %d", what, aesKeyLength, len(key))
	}
	if encoded == "" {
		return nil, fmt.Errorf("%s: ciphertext is empty", what)
	}

	combined, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return nil, fmt.Errorf("%s: decode base64: %w", what, err)
	}
	if len(combined) < gcmNonceLength+gcmTagLength {
		return nil, fmt.Errorf("%s: ciphertext is too short", what)
	}

	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, fmt.Errorf("%s: create AES cipher: %w", what, err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, fmt.Errorf("%s: create AES-GCM: %w", what, err)
	}

	nonce := combined[:gcmNonceLength]
	ciphertext := combined[gcmNonceLength:]
	plaintext, err := gcm.Open(nil, nonce, ciphertext, nil)
	if err != nil {
		return nil, fmt.Errorf("%s: decrypt: %w", what, err)
	}
	return plaintext, nil
}

// decryptServiceAccountPrivateKey matches packages/crypto
// decryptServiceAccountPrivateKey: decrypt the base64 PKCS#8 private key with
// the token-derived AES key, then import it as RSA-OAEP SHA-256.
func decryptServiceAccountPrivateKey(encryptedPrivateKey, token, salt string) (*rsa.PrivateKey, error) {
	key, err := deriveServiceAccountKey(token, salt)
	if err != nil {
		return nil, err
	}

	encodedKey, err := decryptAESGCM(key, encryptedPrivateKey, "service account private key")
	if err != nil {
		return nil, err
	}

	pkcs8, err := base64.StdEncoding.DecodeString(string(encodedKey))
	if err != nil {
		return nil, fmt.Errorf("decode service account private key: %w", err)
	}

	parsed, err := x509.ParsePKCS8PrivateKey(pkcs8)
	if err != nil {
		return nil, fmt.Errorf("parse service account private key: %w", err)
	}
	privateKey, ok := parsed.(*rsa.PrivateKey)
	if !ok {
		return nil, errors.New("service account private key is not an RSA key")
	}
	return privateKey, nil
}

// unwrapProjectKey matches packages/crypto unwrapProjectKeyWithServiceToken.
func unwrapProjectKey(encryptedProjectKey, encryptedPrivateKey, token, salt string) ([]byte, error) {
	privateKey, err := decryptServiceAccountPrivateKey(encryptedPrivateKey, token, salt)
	if err != nil {
		return nil, err
	}
	if encryptedProjectKey == "" {
		return nil, errors.New("encrypted project key is empty")
	}

	wrapped, err := base64.StdEncoding.DecodeString(encryptedProjectKey)
	if err != nil {
		return nil, fmt.Errorf("decode encrypted project key: %w", err)
	}

	projectKey, err := rsa.DecryptOAEP(sha256.New(), rand.Reader, privateKey, wrapped, nil)
	if err != nil {
		return nil, fmt.Errorf("decrypt project key: %w", err)
	}
	if len(projectKey) != aesKeyLength {
		return nil, fmt.Errorf("project key must be %d bytes, got %d", aesKeyLength, len(projectKey))
	}
	return projectKey, nil
}

// decryptSecretValue matches packages/crypto decryptSecret.
func decryptSecretValue(projectKey []byte, encryptedValue string) (string, error) {
	plaintext, err := decryptAESGCM(projectKey, encryptedValue, "secret value")
	if err != nil {
		return "", err
	}
	return string(plaintext), nil
}
