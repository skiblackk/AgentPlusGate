package agent

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/skiblackk/AgentPlusGate/gateway/internal/api"
	"github.com/skiblackk/AgentPlusGate/gateway/internal/config"
	"github.com/skiblackk/AgentPlusGate/gateway/internal/hostinfo"
	"github.com/skiblackk/AgentPlusGate/gateway/internal/logging"
	"github.com/skiblackk/AgentPlusGate/gateway/internal/tunnel"
)

// reconcile brings the host's WireGuard state in line with what the server says
// this gateway is allowed to do, then reports back what the kernel actually
// shows.
//
// Ordering matters and is deliberate:
//
//  1. Read desired state. If the server cannot be reached, change nothing — the
//     last known state keeps working, and we never invent policy offline.
//  2. Load the host's own keypair. The private half never leaves this machine.
//  3. Program the interface, pruning revoked peers first.
//  4. Read the kernel's counters and handshake times.
//  5. Report those facts. This is what moves a connection to `active`.
//
// Any failure at 1-3 leaves the tunnel in its previous state and is reported as
// such; it is never reported as healthy.
func (r *Runner) reconcile(ctx context.Context) {
	want, err := r.fetchDesired()
	if err != nil {
		var apiErr *api.APIError
		if errors.As(err, &apiErr) && apiErr.Fatal() {
			// Revoked mid-flight: take the tunnel down rather than keep serving
			// access the owner just removed.
			if downErr := tunnel.Down(); downErr != nil {
				logging.Warn("could not remove interface after revocation", "error", downErr.Error())
			} else {
				logging.Info("interface removed: this gateway is no longer authorised")
			}
			return
		}
		logging.Warn("could not fetch tunnel state; leaving existing state untouched", "error", err.Error())
		return
	}

	if !want.Ready {
		logging.Debug("server has not been given this gateway's public key yet",
			"required_actions", fmt.Sprint(want.RequiredActions))
	}

	privPath, priv, err := r.ensureKeypair()
	if err != nil {
		logging.Warn("no wireguard keypair on this host", "error", err.Error())
		return
	}
	// The private key is used by wg through the file; it is never logged and
	// never sent. We only need its public half for reporting, computed below.
	_ = priv

	cfg := tunnel.Config{
		Address:        want.Gateway.Address,
		ListenPort:     want.Gateway.ListenPort,
		PrivateKeyPath: privPath,
		Peers:          make([]tunnel.Peer, 0, len(want.Peers)),
	}
	for _, p := range want.Peers {
		// The gateway needs the device's own address here, not the list of
		// networks the device may reach. See the note in the tunnel route.
		allowed := p.GatewayAllowedIPs
		if len(allowed) == 0 && p.AssignedIP != "" {
			allowed = []string{p.AssignedIP}
		}
		cfg.Peers = append(cfg.Peers, tunnel.Peer{
			DevicePublicKey: p.DevicePublicKey,
			AllowedIPs:      allowed,
		})
	}

	if _, err := tunnel.Up(cfg); err != nil {
		logging.Error("could not bring the tunnel up", "error", err.Error())
		r.report(ctx, want, false, nil)
		return
	}

	stats, err := tunnel.Stats()
	if err != nil {
		logging.Warn("could not read interface state", "error", err.Error())
		r.report(ctx, want, tunnel.IsUp(), nil)
		return
	}

	r.report(ctx, want, tunnel.IsUp(), stats)
}

// ensureKeypair loads the host keypair, creating it on first run with mode 0600.
// Returns the path (for wg) and the private key (used only to derive the public).
func (r *Runner) ensureKeypair() (string, string, error) {
	path, err := config.WireGuardKeyPath()
	if err != nil {
		return "", "", err
	}
	if priv, err := config.ReadPrivateKey(path); err == nil && priv != "" {
		return path, priv, nil
	}
	priv, _, err := tunnel.GenerateKey()
	if err != nil {
		return "", "", err
	}
	if err := config.WritePrivateKey(path, priv); err != nil {
		return "", "", err
	}
	logging.Info("generated a new wireguard keypair on this host", "path", path)
	return path, priv, nil
}

// publicKey derives this host's public key from the local private key. It is a
// local computation; nothing secret is transmitted.
func (r *Runner) publicKey() (string, error) {
	_, priv, err := r.ensureKeypair()
	if err != nil {
		return "", err
	}
	return tunnel.PublicKeyFor(priv)
}

// fetchDesired asks the server what this gateway should be running.
func (r *Runner) fetchDesired() (*api.TunnelDesired, error) {
	nonce, err := api.NewNonce()
	if err != nil {
		return nil, err
	}
	return r.client.TunnelDesired(r.state.AuthToken(), nonce,
		time.Now().UTC().Format(time.RFC3339))
}

// report sends observed reality. Stats may be nil when the interface is down;
// that is reported honestly rather than omitted.
func (r *Runner) report(ctx context.Context, want *api.TunnelDesired, up bool, stats []tunnel.PeerStats) {
	pub, err := r.publicKey()
	if err != nil {
		logging.Debug("no local public key to report", "error", err.Error())
	}

	nonce, err := api.NewNonce()
	if err != nil {
		logging.Warn("could not build nonce for report", "error", err.Error())
		return
	}

	peers := make([]api.PeerReport, 0, len(stats))
	for _, s := range stats {
		p := api.PeerReport{
			DevicePublicKey: s.DevicePublicKey,
			TransferRx:      s.TransferRx,
			TransferTx:      s.TransferTx,
		}
		// Empty means "never completed a handshake". The server treats that as
		// not-working, which is the whole point.
		if !s.LastHandshake.IsZero() {
			p.LastHandshakeAt = s.LastHandshake.Format(time.RFC3339)
		}
		peers = append(peers, p)
	}

	if len(peers) > 0 {
		logging.Info("reporting tunnel state",
			"interface_up", up,
			"peers", len(peers),
			"first_peer_handshake", peers[0].LastHandshakeAt,
			"public_key_len", len(pub))
	} else {
		logging.Info("reporting tunnel state with NO peers", "interface_up", up)
	}

	// The endpoint is what a phone dials. Without it no client can reach this
	// host, so it is reported every time, and left empty when it cannot be
	// determined rather than guessed.
	host := hostinfo.Collect()
	endpoint := hostinfo.Endpoint(want.Gateway.ListenPort)

	res, err := r.client.ReportTunnel(r.state.AuthToken(), api.TunnelReport{
		Nonce:        nonce,
		Timestamp:    time.Now().UTC().Format(time.RFC3339),
		InterfaceUp:  up,
		ListenPort:   want.Gateway.ListenPort,
		PublicKey:    pub,
		Endpoint:     endpoint,
		LANInterface: host.LANInterface,
		LANSubnet:    want.LANSubnet,
		Peers:        peers,
	})
	if err != nil {
		logging.Warn("tunnel report rejected", "error", err.Error())
		return
	}
	if len(res.ConnectionsActivated) > 0 || len(res.ConnectionsDegraded) > 0 {
		logging.Info("connection state changed",
			"activated", len(res.ConnectionsActivated),
			"degraded", len(res.ConnectionsDegraded))
	}
	logging.Debug("tunnel state reported", "interface_up", up, "peers", len(peers))
}
