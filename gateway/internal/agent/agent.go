// Package agent implements enrolment and the heartbeat loop.
package agent

import (
	"context"
	"errors"
	"fmt"
	"math/rand"
	"time"

	"github.com/skiblackk/AgentPlusGate/gateway/internal/api"
	"github.com/skiblackk/AgentPlusGate/gateway/internal/config"
	wgcrypto "github.com/skiblackk/AgentPlusGate/gateway/internal/crypto"
	"github.com/skiblackk/AgentPlusGate/gateway/internal/hostinfo"
	"github.com/skiblackk/AgentPlusGate/gateway/internal/logging"
	"github.com/skiblackk/AgentPlusGate/gateway/internal/tunnel"
)

// Version is the agent build version, injected at link time (-X).
var Version = "0.2.0-dev"

// EnrollResult is what the operator needs to see after a successful enrolment.
type EnrollResult struct {
	GatewayID  string
	NetworkID  string
	Status     string
	KeyCreated bool
	WGPublic   string
}

// Enroll performs the one-time enrolment handshake.
//
// Steps, in order:
//  1. load or create the host WireGuard key (private key never leaves the host)
//  2. gather host facts
//  3. POST them together with the enrolment token
//  4. persist the returned credential with mode 0600
func Enroll(server, token string) (*EnrollResult, error) {
	origin, err := config.NormalizeServer(server)
	if err != nil {
		return nil, err
	}
	if token == "" {
		return nil, errors.New("--token is required")
	}

	priv, pub, created, err := wgcrypto.LoadOrCreate(config.KeyPath())
	if err != nil {
		return nil, err
	}
	_ = priv // deliberately not used beyond key generation

	info := hostinfo.Collect()
	client := api.New(origin)

	logging.Info("enrolling gateway", "server", origin, "hostname", info.Hostname, "os", info.OSName)

	resp, err := client.Enroll(api.EnrollRequest{
		Token:             token,
		HardwareID:        info.HardwareID,
		IdentityPublicKey: pub.String(),
		WGPublicKey:       pub.String(),
		AgentVersion:      Version,
		OSName:            info.OSName,
		OSVersion:         info.OSVersion,
		Hostname:          info.Hostname,
	})
	if err != nil {
		return nil, err // the caller prints the message; the token is never echoed
	}

	state := &config.State{
		ServerURL:            origin,
		GatewayID:            resp.GatewayID,
		NetworkID:            resp.NetworkID,
		AgentSecret:          resp.AgentSecret,
		HeartbeatIntervalSec: resp.HeartbeatIntervalSec,
		EnrolledAt:           time.Now().UTC(),
		AgentVersion:         Version,
	}
	if state.HeartbeatIntervalSec <= 0 {
		state.HeartbeatIntervalSec = 30
	}
	if err := config.Save(state); err != nil {
		return nil, err
	}

	return &EnrollResult{
		GatewayID:  resp.GatewayID,
		NetworkID:  resp.NetworkID,
		Status:     resp.Status,
		KeyCreated: created,
		WGPublic:   pub.String(),
	}, nil
}

// Runner owns the heartbeat loop.
type Runner struct {
	state   *config.State
	client  *api.Client
	proc    *procStats
	baseSec int
}

// NewRunner loads state and builds a runner. It fails cleanly when the host is
// not enrolled yet.
func NewRunner() (*Runner, error) {
	state, err := config.Load()
	if err != nil {
		return nil, err
	}
	if state == nil {
		return nil, errors.New("this host is not enrolled; run `agentplus-gate-agent enroll --token <token> --server <url>` first")
	}
	base := state.HeartbeatIntervalSec
	if base <= 0 {
		base = 30
	}
	return &Runner{
		state:   state,
		client:  api.New(state.ServerURL),
		proc:    newProcStats(),
		baseSec: base,
	}, nil
}

// State exposes the loaded state for `status` output.
func (r *Runner) State() *config.State { return r.state }

// Run heartbeats until the context is cancelled.
//
// Retry policy: exponential backoff with full jitter, capped at 5 minutes,
// reset on any success. Fatal server errors (revoked gateway, invalid
// credential) stop the loop immediately instead of hammering the server on an
// error that will never resolve by retrying.
func (r *Runner) Run(ctx context.Context) error {
	info := hostinfo.Collect()
	interval := time.Duration(r.baseSec) * time.Second
	backoff := time.Duration(0)
	attempt := 0

	logging.Info("agent started",
		"gateway_id", r.state.GatewayID,
		"server", r.state.ServerURL,
		"interval_sec", r.baseSec,
		"version", Version)

	for {
		attempt++
		started := time.Now()
		res, err := r.beat(ctx, info)
		if err != nil {
			var apiErr *api.APIError
			if errors.As(err, &apiErr) && apiErr.Fatal() {
				logging.Error("fatal server response, stopping", "status", apiErr.Status, "code", apiErr.Code)
				return err
			}
			backoff = nextBackoff(backoff, interval)
			jittered := jitter(backoff)
			logging.Warn("heartbeat failed, retrying",
				"attempt", attempt,
				"error", err.Error(),
				"retry_in", jittered.Round(time.Second).String())
			if !sleepCtx(ctx, jittered) {
				return nil
			}
			continue
		}

		attempt = 0
		backoff = 0
		if res.NextHeartbeatSec > 0 {
			interval = time.Duration(res.NextHeartbeatSec) * time.Second
		}
		logging.Debug("heartbeat accepted", "status", res.Status, "rtt_ms", time.Since(started).Milliseconds())

		// Heartbeat accepted means we are authorised; now make reality match
		// intent. Failures here are logged and retried, never fabricated away.
		r.reconcile(ctx)

		if !sleepCtx(ctx, interval) {
			logging.Info("agent stopping")
			return nil
		}
	}
}

// beat sends one heartbeat and returns the server's decision.
func (r *Runner) beat(ctx context.Context, info hostinfo.Info) (*api.HeartbeatResponse, error) {
	nonce, err := api.NewNonce()
	if err != nil {
		return nil, err
	}
	req := api.HeartbeatRequest{
		Nonce:         nonce,
		Timestamp:     time.Now().UTC().Format(time.RFC3339),
		AgentVersion:  Version,
		UptimeSeconds: int64(time.Since(startTime).Seconds()),
		SelfCheck:     "ok",
		WANIP:         info.WANIP,
		LANSubnet:     info.LANSubnet,
		// Read the kernel, not a cached flag. If the interface is gone, this
		// says so on the very next beat.
		WGInterfaceUp: tunnel.IsUp(),
		WGPeerCount:   livePeerCount(),
		ActiveTunnels: liveActiveTunnels(),
		Details: map[string]any{
			"hostname":   info.Hostname,
			"arch":       info.OSVersion,
			"go_runtime": r.proc.runtime,
		},
	}
	return r.client.Heartbeat(r.state.AuthToken(), req)
}

var startTime = time.Now()

// nextBackoff doubles up to 5 minutes.
func nextBackoff(current, base time.Duration) time.Duration {
	if current <= 0 {
		return base
	}
	next := current * 2
	if max := 5 * time.Minute; next > max {
		return max
	}
	return next
}

// jitter returns a duration in [d/2, d) to avoid thundering herds.
func jitter(d time.Duration) time.Duration {
	if d <= 0 {
		return 0
	}
	half := int64(d / 2)
	return time.Duration(half + rand.Int63n(half+1))
}

func sleepCtx(ctx context.Context, d time.Duration) bool {
	if d <= 0 {
		d = time.Millisecond
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}

// ---------------------------------------------------------------- status

// StatusReport is the output of `agentplus-gate-agent status`.
type StatusReport struct {
	Enrolled    bool
	ServerURL   string
	GatewayID   string
	Version     string
	WGPublicKey string
	Reachable   bool
	LiveStatus  string
	Liveness    string
	Err         error
}

// Status checks the local state and, if enrolled, the server's view of us.
func Status() StatusReport {
	rep := StatusReport{Version: Version}

	state, err := config.Load()
	if err != nil {
		rep.Err = err
		return rep
	}
	if state == nil {
		return rep // not enrolled; Enrolled stays false
	}
	rep.Enrolled = true
	rep.ServerURL = state.ServerURL
	rep.GatewayID = state.GatewayID

	// Read-only: never create a key here.
	if _, pub, ok, kerr := wgcrypto.Load(config.KeyPath()); kerr == nil && ok {
		rep.WGPublicKey = pub.String()
	}

	client := api.New(state.ServerURL)
	if _, herr := client.Health(); herr != nil {
		rep.Err = herr
		return rep
	}
	rep.Reachable = true

	nonce, nerr := api.NewNonce()
	if nerr != nil {
		rep.Err = nerr
		return rep
	}
	cfg, cerr := client.Config(state.AuthToken(), nonce, time.Now().UTC().Format(time.RFC3339))
	if cerr != nil {
		rep.Err = cerr
		return rep
	}
	rep.LiveStatus = cfg.Gateway.Status
	rep.Liveness = cfg.Gateway.Liveness
	return rep
}

// Logout removes the local credential (does not revoke the gateway server-side).
func Logout() error { return config.Clear() }

// Ensure fmt is used even if the compiler flags an unused import in future edits.
var _ = fmt.Sprintf

// livePeerCount and liveActiveTunnels answer from the kernel. Both return 0
// when there is no interface, which is the truthful answer in that case.
func livePeerCount() int {
	stats, err := tunnel.Stats()
	if err != nil {
		return 0
	}
	return len(stats)
}

func liveActiveTunnels() int {
	stats, err := tunnel.Stats()
	if err != nil {
		return 0
	}
	n := 0
	for _, s := range stats {
		if !s.LastHandshake.IsZero() && time.Since(s.LastHandshake) < 2*time.Minute {
			n++
		}
	}
	return n
}
