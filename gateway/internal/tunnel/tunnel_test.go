package tunnel

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// These tests need root and the WireGuard kernel module. They are skipped
// (not failed) on a host that cannot run them, so `go test ./...` still works on
// a developer laptop — but when they DO run, they exercise the real kernel.
func requireRealWG(t *testing.T) {
	t.Helper()
	if err := Available(); err != nil {
		t.Skipf("real WireGuard unavailable: %v", err)
	}
	if os.Geteuid() != 0 {
		t.Skip("needs root to create interfaces")
	}
}

func writeKey(t *testing.T) (path, pub string) {
	t.Helper()
	priv, pub, err := GenerateKey()
	if err != nil {
		t.Fatalf("GenerateKey: %v", err)
	}
	p := filepath.Join(t.TempDir(), "wg.key")
	if err := os.WriteFile(p, []byte(priv+"\n"), 0o600); err != nil {
		t.Fatalf("write key: %v", err)
	}
	return p, pub
}

// TestUpCreatesARealInterface is the core claim of Phase 3: the agent can put a
// real interface on a real kernel and verify it, rather than reporting intent.
func TestUpCreatesARealInterface(t *testing.T) {
	requireRealWG(t)
	defer func() { _ = Down() }()

	keyPath, _ := writeKey(t)
	_, devicePub, err := GenerateKey()
	if err != nil {
		t.Fatalf("device key: %v", err)
	}

	ifIsUp, err := Up(Config{
		Address:        "100.64.0.1/32",
		ListenPort:     51820,
		PrivateKeyPath: keyPath,
		Peers: []Peer{{
			DevicePublicKey: devicePub,
			AllowedIPs:      []string{"100.64.0.2/32"},
		}},
	})
	if err != nil {
		t.Fatalf("Up: %v", err)
	}
	if ifIsUp != Interface {
		t.Fatalf("got interface %q, want %q", ifIsUp, Interface)
	}
	if !IsUp() {
		t.Fatal("IsUp() is false right after a successful Up() — that would be a lie")
	}

	stats, err := Stats()
	if err != nil {
		t.Fatalf("Stats: %v", err)
	}
	if len(stats) != 1 {
		t.Fatalf("expected 1 peer, got %d", len(stats))
	}
	if stats[0].DevicePublicKey != devicePub {
		t.Fatalf("peer key mismatch")
	}
	// A configured peer is useless if nothing routes to it: WireGuard installs
	// no routes on its own, and without one the handshake succeeds while all
	// application traffic silently dies.
	if !RoutesPresent([]Peer{{DevicePublicKey: devicePub, AllowedIPs: []string{"100.64.0.2/32"}}}) {
		t.Fatal("no route was installed to the peer address")
	}

	// Configured is not the same as working: no handshake has happened.
	if !stats[0].LastHandshake.IsZero() {
		t.Fatalf("a peer that never connected reports handshake %v", stats[0].LastHandshake)
	}
}

// TestRevokedPeerIsActuallyRemoved proves revocation reaches the kernel.
func TestRevokedPeerIsActuallyRemoved(t *testing.T) {
	requireRealWG(t)
	defer func() { _ = Down() }()

	keyPath, _ := writeKey(t)
	_, devA, _ := GenerateKey()
	_, devB, _ := GenerateKey()

	base := Config{Address: "100.64.0.1/32", ListenPort: 51821, PrivateKeyPath: keyPath,
		Peers: []Peer{
			{DevicePublicKey: devA, AllowedIPs: []string{"100.64.0.2/32"}},
			{DevicePublicKey: devB, AllowedIPs: []string{"100.64.0.3/32"}},
		}}
	if _, err := Up(base); err != nil {
		t.Fatalf("Up: %v", err)
	}
	if s, _ := Stats(); len(s) != 2 {
		t.Fatalf("expected 2 peers, got %d", len(s))
	}

	// Server now says only devA may connect.
	base.Peers = base.Peers[:1]
	if _, err := Up(base); err != nil {
		t.Fatalf("Up after revoke: %v", err)
	}
	s, _ := Stats()
	if len(s) != 1 || s[0].DevicePublicKey != devA {
		t.Fatalf("revoked peer is still present: %+v", s)
	}
}

// TestUpRejectsIncompleteServerConfig guards against the agent inventing
// settings the server never sent.
func TestUpRejectsIncompleteServerConfig(t *testing.T) {
	keyPath, _ := writeKey(t)
	if _, err := Up(Config{ListenPort: 51822, PrivateKeyPath: keyPath}); err == nil {
		t.Fatal("Up accepted a config with no address")
	}
	if _, err := Up(Config{Address: "100.64.0.1/32", PrivateKeyPath: keyPath}); err == nil {
		t.Fatal("Up accepted a config with no listen port")
	}
}

// TestDownIsIdempotent keeps stop/start cycles from failing on a clean host.
func TestDownIsIdempotent(t *testing.T) {
	if err := Down(); err != nil {
		t.Fatalf("Down on a clean host returned %v", err)
	}
	if IsUp() {
		t.Fatal("IsUp() true with no interface")
	}
}

// TestKeypairRoundTrip checks the key format the server's CHECK constraint
// expects, so an upload can never be rejected for shape.
func TestKeypairRoundTrip(t *testing.T) {
	requireRealWG(t)
	priv, pub, err := GenerateKey()
	if err != nil {
		t.Skipf("wg not available: %v", err)
	}
	if len(priv) != 44 || len(pub) != 44 {
		t.Fatalf("unexpected key length priv=%d pub=%d", len(priv), len(pub))
	}
	if !strings.HasSuffix(pub, "=") {
		t.Fatalf("public key does not end with '=': %q", pub)
	}
	if priv == pub {
		t.Fatal("private and public key are identical")
	}
}

// TestStatsReportsNothingWhenDown is the anti-fabrication test: with no
// interface there must be no invented peers.
func TestStatsReportsNothingWhenDown(t *testing.T) {
	_ = Down()
	if _, err := Stats(); err == nil {
		t.Fatal("Stats() succeeded with no interface — it must not invent state")
	}
	time.Sleep(10 * time.Millisecond)
}
