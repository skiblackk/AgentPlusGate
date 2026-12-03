package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func withTempStateDir(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("AGENTPLUS_STATE_DIR", dir)
	return dir
}

func TestLoadReturnsNilWhenNotEnrolled(t *testing.T) {
	withTempStateDir(t)
	s, err := Load()
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if s != nil {
		t.Fatal("expected nil state for a fresh host")
	}
}

func TestSaveAndLoadRoundTripWith0600(t *testing.T) {
	withTempStateDir(t)
	in := &State{
		ServerURL:            "https://agentplus-gate.vercel.app",
		GatewayID:            "11111111-2222-3333-4444-555555555555",
		NetworkID:            "66666666-7777-8888-9999-000000000000",
		AgentSecret:          "agsk_test_secret_value_that_is_long_enough",
		HeartbeatIntervalSec: 30,
		EnrolledAt:           time.Now().UTC().Truncate(time.Second),
		AgentVersion:         "0.2.0",
	}
	if err := Save(in); err != nil {
		t.Fatalf("save: %v", err)
	}

	fi, err := os.Stat(StatePath())
	if err != nil {
		t.Fatalf("stat: %v", err)
	}
	if perm := fi.Mode().Perm(); perm != 0o600 {
		t.Fatalf("want state mode 0600, got %04o", perm)
	}

	out, err := Load()
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if out.AgentSecret != in.AgentSecret || out.GatewayID != in.GatewayID {
		t.Fatal("round trip mismatch")
	}
	if out.HeartbeatIntervalSec != 30 {
		t.Fatalf("interval not preserved: %d", out.HeartbeatIntervalSec)
	}
}

func TestLoadRejectsIncompleteState(t *testing.T) {
	dir := withTempStateDir(t)
	path := filepath.Join(dir, DefaultStateFile)
	if err := os.WriteFile(path, []byte(`{"server_url":"https://x","gateway_id":"","agent_secret":""}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Load(); err == nil {
		t.Fatal("expected an error for incomplete state")
	}
}

func TestLoadRejectsCorruptJSON(t *testing.T) {
	dir := withTempStateDir(t)
	if err := os.WriteFile(filepath.Join(dir, DefaultStateFile), []byte("{not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Load(); err == nil {
		t.Fatal("expected an error for corrupt state")
	}
}

func TestClearRemovesStateAndKey(t *testing.T) {
	dir := withTempStateDir(t)
	if err := Save(&State{GatewayID: "g", AgentSecret: "s3cret_value_long_enough_ok"}); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, DefaultKeyFile), []byte("k"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := Clear(); err != nil {
		t.Fatalf("clear: %v", err)
	}
	if _, err := os.Stat(StatePath()); !os.IsNotExist(err) {
		t.Fatal("state file still present")
	}
	if _, err := os.Stat(filepath.Join(dir, DefaultKeyFile)); !os.IsNotExist(err) {
		t.Fatal("key file still present")
	}
	// Clearing twice must not error: systemd may run logout on a clean host.
	if err := Clear(); err != nil {
		t.Fatalf("second clear: %v", err)
	}
}

func TestNormalizeServer(t *testing.T) {
	ok := map[string]string{
		"example.com":              "https://example.com",
		"https://example.com":      "https://example.com",
		"https://example.com/":     "https://example.com",
		"  https://a.example/x/  ": "https://a.example/x",
		"http://localhost:3000":    "http://localhost:3000",
		"http://127.0.0.1:8080":    "http://127.0.0.1:8080",
	}
	for in, want := range ok {
		got, err := NormalizeServer(in)
		if err != nil {
			t.Fatalf("%q: unexpected error %v", in, err)
		}
		if got != want {
			t.Fatalf("%q: got %q want %q", in, got, want)
		}
	}

	// Plain http to a remote host must be refused: the agent sends a bearer
	// credential on every heartbeat.
	for _, bad := range []string{"", "   ", "http://example.com", "ftp://example.com"} {
		if _, err := NormalizeServer(bad); err == nil {
			t.Fatalf("expected refusal for %q", bad)
		}
	}
}

// Regression test: the API expects "<gateway_id>.<agent_secret>". Shipping the
// bare secret produced a 401 in the first end-to-end run.
func TestAuthTokenFormat(t *testing.T) {
	s := &State{GatewayID: "11111111-2222-3333-4444-555555555555", AgentSecret: "agsk_secret"}
	want := "11111111-2222-3333-4444-555555555555.agsk_secret"
	if got := s.AuthToken(); got != want {
		t.Fatalf("got %q want %q", got, want)
	}
	// The gateway id must be parseable by splitting on the first dot only.
	if !strings.Contains(s.AuthToken(), ".") {
		t.Fatal("token must contain a separator")
	}
}
