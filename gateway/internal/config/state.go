package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Default paths. Everything the agent persists lives under a single directory
// with 0700 permissions so an unprivileged user cannot read the credential.
const (
	DefaultStateDir  = "/etc/agentplus-gate"
	DefaultStateFile = "state.json"
	DefaultKeyFile   = "private.key"
)

// State is the agent's persisted state: everything it needs to resume after a
// restart without re-enrolling.
//
// The agent secret is a bearer credential. It is stored only in this file
// (mode 0600) and is never written to logs.
type State struct {
	ServerURL            string    `json:"server_url"`
	GatewayID            string    `json:"gateway_id"`
	NetworkID            string    `json:"network_id"`
	AgentSecret          string    `json:"agent_secret"`
	HeartbeatIntervalSec int       `json:"heartbeat_interval_sec"`
	EnrolledAt           time.Time `json:"enrolled_at"`
	AgentVersion         string    `json:"agent_version"`
}

func StateDirPath() string {
	// AGENTPLUS_ETC_DIR is the documented override (tests and packaging use it);
	// AGENTPLUS_STATE_DIR is kept because earlier test suites set it.
	for _, env := range []string{"AGENTPLUS_ETC_DIR", "AGENTPLUS_STATE_DIR"} {
		if dir := os.Getenv(env); dir != "" {
			return dir
		}
	}
	return DefaultStateDir
}

func StatePath() string { return filepath.Join(StateDirPath(), DefaultStateFile) }
func KeyPath() string   { return filepath.Join(StateDirPath(), DefaultKeyFile) }

// Load reads persisted state. A missing file returns (nil, nil) so callers can
// distinguish "not enrolled yet" from a real error.
func Load() (*State, error) {
	path := StatePath()
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read state: %w", err)
	}
	var s State
	if err := json.Unmarshal(b, &s); err != nil {
		return nil, fmt.Errorf("parse state %s: %w", path, err)
	}
	if s.AgentSecret == "" || s.GatewayID == "" {
		return nil, fmt.Errorf("state %s is incomplete; re-enrol this gateway", path)
	}
	return &s, nil
}

// AuthToken returns the bearer credential in the form the API expects:
// "<gateway_id>.<agent_secret>". Composing it here means the rest of the agent
// can never send a bare secret by mistake.
func (s *State) AuthToken() string {
	return s.GatewayID + "." + s.AgentSecret
}

// Save writes state atomically with mode 0600 and directory mode 0700.
func Save(s *State) error {
	dir := StateDirPath()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("create state dir: %w", err)
	}
	b, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return fmt.Errorf("encode state: %w", err)
	}
	tmp := StatePath() + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return fmt.Errorf("write state: %w", err)
	}
	if err := os.Chmod(tmp, 0o600); err != nil {
		return fmt.Errorf("chmod state: %w", err)
	}
	return os.Rename(tmp, StatePath())
}

// NormalizeServer turns a user-supplied server value into an origin URL.
// Accepts "example.com", "https://example.com", "https://example.com/".
func NormalizeServer(in string) (string, error) {
	s := strings.TrimSpace(in)
	if s == "" {
		return "", fmt.Errorf("--server is required")
	}
	if !strings.Contains(s, "://") {
		// Default to https: an agent must never send its secret in clear text.
		s = "https://" + s
	}
	s = strings.TrimRight(s, "/")
	if !strings.HasPrefix(s, "https://") && !strings.HasPrefix(s, "http://localhost") && !strings.HasPrefix(s, "http://127.0.0.1") {
		return "", fmt.Errorf("server must use https (got %q)", s)
	}
	return s, nil
}

// Clear removes the persisted credential and private key. Used by `logout`.
func Clear() error {
	var firstErr error
	for _, p := range []string{StatePath(), KeyPath()} {
		if err := os.Remove(p); err != nil && !errors.Is(err, os.ErrNotExist) && firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}

// ---------------------------------------------------------------------------
// WireGuard key material
// ---------------------------------------------------------------------------
//
// The private key lives beside the agent state, in a 0600 file, and is never
// logged, transmitted, or included in `status` output. `wg` reads it directly
// from the file.

// WireGuardKeyPath is where this host's private key is stored.
func WireGuardKeyPath() (string, error) {
	dir := StateDirPath()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", fmt.Errorf("create state dir: %w", err)
	}
	return filepath.Join(dir, "wg-private.key"), nil
}

// ReadPrivateKey returns the stored private key, or "" when none exists.
func ReadPrivateKey(path string) (string, error) {
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("read key: %w", err)
	}
	return strings.TrimSpace(string(b)), nil
}

// WritePrivateKey stores the key with 0600 permissions. Written to a temp file
// and renamed so a partial write can never leave a truncated key behind.
func WritePrivateKey(path, key string) error {
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, []byte(key+"\n"), 0o600); err != nil {
		return fmt.Errorf("write key: %w", err)
	}
	if err := os.Chmod(tmp, 0o600); err != nil {
		return fmt.Errorf("chmod key: %w", err)
	}
	if err := os.Rename(tmp, path); err != nil {
		return fmt.Errorf("install key: %w", err)
	}
	return nil
}
