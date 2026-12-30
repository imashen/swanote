package security

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"math/big"

	"golang.org/x/crypto/bcrypt"
)

// Unambiguous 32-char Crockford-like alphabet (excludes 0, O, 1, I).
const ShareCodeAlphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
const ShareCodeLength = 8

var ErrPasswordTooLong = errors.New("password exceeds maximum length of 72 bytes")

// GenerateShareCode uses crypto/rand with unbiased rejection sampling via big.Int.
func GenerateShareCode(length int) (string, error) {
	if length <= 0 {
		length = ShareCodeLength
	}
	alphabetLen := big.NewInt(int64(len(ShareCodeAlphabet)))
	out := make([]byte, length)
	for i := 0; i < length; i++ {
		n, err := rand.Int(rand.Reader, alphabetLen)
		if err != nil {
			return "", err
		}
		out[i] = ShareCodeAlphabet[n.Int64()]
	}
	return string(out), nil
}

// GenerateRandomHex returns a lowercase hex string from numBytes of crypto/rand entropy.
func GenerateRandomHex(numBytes int) (string, error) {
	b := make([]byte, numBytes)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

// HashToken returns lowercase hex SHA-256 of the raw token.
func HashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// VerifyTokenHash hashes token and compares against expectedHash in constant time.
func VerifyTokenHash(token, expectedHash string) bool {
	if token == "" || expectedHash == "" {
		return false
	}
	got := HashToken(token)
	if len(got) != len(expectedHash) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(got), []byte(expectedHash)) == 1
}

// HashPassword hashes a room password with bcrypt (DefaultCost).
func HashPassword(password string) (string, error) {
	if len(password) > 72 {
		return "", ErrPasswordTooLong
	}
	hashed, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return "", err
	}
	return string(hashed), nil
}

// VerifyPassword verifies a room password against a stored bcrypt hash.
func VerifyPassword(password, hash string) bool {
	if password == "" || hash == "" || len(password) > 72 {
		return false
	}
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) == nil
}
