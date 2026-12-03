package wgcrypto

import (
	"encoding/base64"
	"os"
	"path/filepath"
	"testing"
)

// A known key pair used to prove our parsing and public-key derivation match an
// independent implementation. The expected value was produced by OpenSSL
// (via Node's crypto module, PKCS#8 -> SPKI X25519), not by this package, so
// this is a real cross-check rather than a snapshot of our own output.
//
// Verify independently with:
//
//	wg pubkey < <(echo yAnz5TF+lXXJte14tji3zlMNq+hd2rYUIgJBgB3fBmk=)
const (
	knownPrivate = "yAnz5TF+lXXJte14tji3zlMNq+hd2rYUIgJBgB3fBmk="
	knownPublic  = "HIgo9xNzJMWLKASShiTqIybxZ0U3wGLiUeJ1PKf8ykw="
)

func TestPublicKeyMatchesReferenceVector(t *testing.T) {
	priv, err := ParsePrivateKey(knownPrivate)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	pub, err := priv.Public()
	if err != nil {
		t.Fatalf("derive: %v", err)
	}
	if got, want := pub.String(), knownPublic; got != want {
		t.Fatalf("public key mismatch\n got %s\nwant %s", got, want)
	}
}

func TestGenerateClampsCorrectly(t *testing.T) {
	for i := 0; i < 64; i++ {
		k, err := GeneratePrivateKey()
		if err != nil {
			t.Fatalf("generate: %v", err)
		}
		// WireGuard clamping: low three bits of byte 0 clear, top bit of byte 31
		// clear, second-to-top bit of byte 31 set.
		if k[0]&0b111 != 0 {
			t.Fatalf("byte 0 not clamped: %08b", k[0])
		}
		if k[31]&0b10000000 != 0 {
			t.Fatalf("byte 31 top bit set: %08b", k[31])
		}
		if k[31]&0b01000000 == 0 {
			t.Fatalf("byte 31 second bit not set: %08b", k[31])
		}
		if _, err := k.Public(); err != nil {
			t.Fatalf("derive: %v", err)
		}
	}
}

func TestGeneratedKeysAreUnique(t *testing.T) {
	seen := map[string]bool{}
	for i := 0; i < 128; i++ {
		k, err := GeneratePrivateKey()
		if err != nil {
			t.Fatal(err)
		}
		if seen[k.String()] {
			t.Fatal("duplicate private key generated")
		}
		seen[k.String()] = true
	}
}

func TestParseRejectsGarbage(t *testing.T) {
	cases := []string{
		"",
		"not base64!!",
		base64.StdEncoding.EncodeToString(make([]byte, 31)), // too short
		base64.StdEncoding.EncodeToString(make([]byte, 33)), // too long
	}
	for _, c := range cases {
		if _, err := ParsePrivateKey(c); err == nil {
			t.Fatalf("expected error for %q", c)
		}
	}
}

func TestValidPublicKey(t *testing.T) {
	if !ValidPublicKey(knownPublic) {
		t.Fatal("known public key rejected")
	}
	for _, bad := range []string{"", "abc", base64.StdEncoding.EncodeToString(make([]byte, 31))} {
		if ValidPublicKey(bad) {
			t.Fatalf("accepted invalid key %q", bad)
		}
	}
}

func TestLoadOrCreatePersistsWith0600(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "sub", "private.key")

	priv, pub, created, err := LoadOrCreate(path)
	if err != nil {
		t.Fatalf("first call: %v", err)
	}
	if !created {
		t.Fatal("expected created=true on first call")
	}

	fi, err := os.Stat(path)
	if err != nil {
		t.Fatalf("stat: %v", err)
	}
	if perm := fi.Mode().Perm(); perm != 0o600 {
		t.Fatalf("want mode 0600, got %04o", perm)
	}

	// Second call must reuse, not regenerate: identity stability matters.
	priv2, pub2, created2, err := LoadOrCreate(path)
	if err != nil {
		t.Fatalf("second call: %v", err)
	}
	if created2 {
		t.Fatal("expected created=false on second call")
	}
	if priv.String() != priv2.String() || pub.String() != pub2.String() {
		t.Fatal("key changed between calls")
	}

	// No temp files left behind.
	entries, _ := os.ReadDir(filepath.Dir(path))
	if len(entries) != 1 {
		t.Fatalf("expected exactly 1 file, found %d", len(entries))
	}
}

// A read-only command must not create key material. This regressed once: the
// `status` command generated a key, so the following `enroll` reported
// "reused existing" instead of creating one.
func TestLoadDoesNotCreate(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "private.key")

	_, _, ok, err := Load(path)
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if ok {
		t.Fatal("expected ok=false for a missing key")
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("Load must not create a private key")
	}

	// And once a key exists, Load must find it without modifying it.
	_, createdPub, created, err := LoadOrCreate(path)
	if err != nil || !created {
		t.Fatalf("load-or-create: %v created=%v", err, created)
	}
	_, loadedPub, ok, err := Load(path)
	if err != nil || !ok {
		t.Fatalf("load: %v ok=%v", err, ok)
	}
	if createdPub.String() != loadedPub.String() {
		t.Fatal("Load returned a different key")
	}
}
