// Package wgcrypto implements the subset of WireGuard key handling the agent
// needs, without requiring the host to have `wg` installed in order to enrol.
//
// Security posture:
//   - The private key is generated in this process, written with mode 0600, and
//     never leaves the host. It is never sent to the server, never logged, and
//     never included in an error message.
//   - Only the Curve25519 public key is transmitted (at enrolment).
//   - The curve arithmetic is the reference `golang.org/x/crypto/curve25519`
//     implementation, i.e. the same primitives WireGuard itself uses.
package wgcrypto

import (
	"crypto/rand"
	"encoding/base64"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/crypto/curve25519"
)

// KeyLen is the length of a Curve25519 key in bytes.
const KeyLen = 32

// PrivateKey is a 32-byte Curve25519 private key.
type PrivateKey [KeyLen]byte

// PublicKey is a 32-byte Curve25519 public key.
type PublicKey [KeyLen]byte

// GeneratePrivateKey returns a fresh, clamped private key from the OS CSPRNG.
func GeneratePrivateKey() (PrivateKey, error) {
	var k PrivateKey
	if _, err := rand.Read(k[:]); err != nil {
		return PrivateKey{}, fmt.Errorf("read random bytes: %w", err)
	}
	clamp(&k)
	return k, nil
}

// clamp applies WireGuard's standard Curve25519 clamping, which is what
// `wg genkey` produces.
func clamp(k *PrivateKey) {
	k[0] &= 248
	k[31] = (k[31] & 127) | 64
}

// Public derives the public key for a private key.
func (k PrivateKey) Public() (PublicKey, error) {
	pub, err := curve25519.X25519(k[:], curve25519.Basepoint)
	if err != nil {
		return PublicKey{}, fmt.Errorf("derive public key: %w", err)
	}
	var out PublicKey
	copy(out[:], pub)
	return out, nil
}

// String returns the standard base64 form used by WireGuard configuration.
func (k PrivateKey) String() string {
	return base64.StdEncoding.EncodeToString(k[:])
}

// String returns the standard base64 form used by WireGuard configuration.
func (k PublicKey) String() string {
	return base64.StdEncoding.EncodeToString(k[:])
}

// ParsePrivateKey decodes a base64 WireGuard private key.
func ParsePrivateKey(s string) (PrivateKey, error) {
	var k PrivateKey
	raw, err := base64.StdEncoding.DecodeString(strings.TrimSpace(s))
	if err != nil {
		return k, fmt.Errorf("private key is not valid base64")
	}
	if len(raw) != KeyLen {
		return k, fmt.Errorf("private key must be %d bytes, got %d", KeyLen, len(raw))
	}
	copy(k[:], raw)
	return k, nil
}

// ValidPublicKey reports whether s is a syntactically valid WireGuard public
// key. It is used to validate server responses before trusting them.
func ValidPublicKey(s string) bool {
	raw, err := base64.StdEncoding.DecodeString(strings.TrimSpace(s))
	return err == nil && len(raw) == KeyLen
}

// Load reads an existing private key without ever creating one. Read-only
// commands use this so that, for example, `status` cannot silently mint key
// material on a host that has not enrolled yet.
func Load(path string) (PrivateKey, PublicKey, bool, error) {
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return PrivateKey{}, PublicKey{}, false, nil
	}
	if err != nil {
		return PrivateKey{}, PublicKey{}, false, fmt.Errorf("read %s: %w", path, err)
	}
	k, perr := ParsePrivateKey(string(data))
	if perr != nil {
		return PrivateKey{}, PublicKey{}, false, fmt.Errorf("%s: %w", path, perr)
	}
	pub, perr := k.Public()
	if perr != nil {
		return PrivateKey{}, PublicKey{}, false, perr
	}
	return k, pub, true, nil
}

// LoadOrCreate reads the private key from path, generating and persisting a new
// one (mode 0600, directory mode 0700) if it does not exist yet.
func LoadOrCreate(path string) (PrivateKey, PublicKey, bool, error) {
	if data, err := os.ReadFile(path); err == nil {
		k, perr := ParsePrivateKey(string(data))
		if perr != nil {
			return PrivateKey{}, PublicKey{}, false, fmt.Errorf("%s: %w", path, perr)
		}
		pub, perr := k.Public()
		return k, pub, false, perr
	} else if !os.IsNotExist(err) {
		return PrivateKey{}, PublicKey{}, false, fmt.Errorf("read %s: %w", path, err)
	}

	k, err := GeneratePrivateKey()
	if err != nil {
		return PrivateKey{}, PublicKey{}, false, err
	}
	pub, err := k.Public()
	if err != nil {
		return PrivateKey{}, PublicKey{}, false, err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return PrivateKey{}, PublicKey{}, false, fmt.Errorf("create key directory: %w", err)
	}
	// Write to a temp file in the same directory, fsync-ish close, then rename,
	// so a crash cannot leave a truncated key behind.
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, []byte(k.String()), 0o600); err != nil {
		return PrivateKey{}, PublicKey{}, false, fmt.Errorf("write private key: %w", err)
	}
	if err := os.Chmod(tmp, 0o600); err != nil {
		return PrivateKey{}, PublicKey{}, false, fmt.Errorf("chmod private key: %w", err)
	}
	if err := os.Rename(tmp, path); err != nil {
		return PrivateKey{}, PublicKey{}, false, fmt.Errorf("install private key: %w", err)
	}
	return k, pub, true, nil
}
