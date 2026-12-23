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
	"encoding/binary"
	"errors"
	"fmt"
	"strings"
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
func decryptAESGCM(key []byte, encoded, what string, additionalData []byte) ([]byte, error) {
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
	plaintext, err := gcm.Open(nil, nonce, ciphertext, additionalData)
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

	encodedKey, err := decryptAESGCM(key, encryptedPrivateKey, "service account private key", nil)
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

// decryptSecretValue matches packages/crypto decryptSecret. A bound value only
// decrypts at the location it was encrypted for.
func decryptSecretValue(projectKey []byte, encryptedValue string, location secretLocation) (string, error) {
	encoded, bound := strings.CutPrefix(encryptedValue, boundSecretPrefix)
	var additionalData []byte
	if bound {
		var err error
		if additionalData, err = location.additionalData(); err != nil {
			return "", err
		}
	}
	plaintext, err := decryptAESGCM(projectKey, encoded, "secret value", additionalData)
	if err != nil {
		return "", err
	}
	return string(plaintext), nil
}
