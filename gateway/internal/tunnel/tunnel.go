// Package tunnel programs and inspects the host's WireGuard interface.
//
// Why shelling out to `wg`/`ip` instead of a netlink library: this code runs as
// root on an operator's machine and must be auditable. Every mutation is a
// command that can be read in the log, reproduced by hand, and reviewed. A
// library is fewer lines but hides exactly the thing that needs scrutiny.
//
// Honesty rules this package enforces:
//   - Up() only reports success if the interface is genuinely UP afterwards.
//   - Stats() reads real counters from the kernel; it never caches or guesses.
//   - If the host lacks WireGuard, Enable() returns a typed error and the agent
//     reports the tunnel as unavailable rather than pretending.
package tunnel

import (
	"errors"
	"fmt"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Interface is the name the agent creates. Deliberately short (ifname limit).
const Interface = "apg0"

// ErrUnsupported means this host cannot run WireGuard at all.
var ErrUnsupported = errors.New("wireguard is not available on this host")

// Peer is what the server told us to add.
type Peer struct {
	DevicePublicKey string
	AllowedIPs      []string
}

// PeerStats is what the kernel says is actually happening.
type PeerStats struct {
	DevicePublicKey string
	LastHandshake   time.Time
	TransferRx      int64
	TransferTx      int64
}

func run(name string, args ...string) (string, error) {
	out, err := exec.Command(name, args...).CombinedOutput()
	return string(out), err
}

// Available reports whether this host can create a WireGuard interface, and
// says why not when it cannot. Used by `doctor` and before every bring-up.
func Available() error {
	if _, err := exec.LookPath("wg"); err != nil {
		return fmt.Errorf("%w: the `wg` tool is not installed", ErrUnsupported)
	}
	if _, err := exec.LookPath("ip"); err != nil {
		return fmt.Errorf("%w: the `ip` tool is not installed", ErrUnsupported)
	}
	if out, err := run("ip", "link", "show", Interface); err == nil && out != "" {
		return nil // already exists
	}
	// Probe with the real thing: creating and destroying a scratch interface.
	scratch := Interface + "-probe"
	_ = exec.Command("ip", "link", "del", "dev", scratch).Run()
	if out, err := run("ip", "link", "add", "dev", scratch, "type", "wireguard"); err != nil {
		return fmt.Errorf("%w: cannot create a wireguard interface (need root and the wireguard kernel module): %s",
			ErrUnsupported, strings.TrimSpace(out))
	}
	_ = exec.Command("ip", "link", "del", "dev", scratch).Run()
	return nil
}

// Config is the desired state, derived entirely from server state.
type Config struct {
	// Address is this gateway's address inside the tunnel, e.g. 100.64.0.1/32.
	Address string
	// ListenPort is the UDP port devices dial.
	ListenPort int
	// PrivateKeyPath is the 0600 file holding the gateway private key.
	PrivateKeyPath string
	// Peers are the approved devices.
	Peers []Peer
}

// Up applies want to the interface, creating it if needed.
//
// Idempotent: running it twice with the same input leaves the same state.
// Returns the interface name on success.
func Up(want Config) (string, error) {
	if err := Available(); err != nil {
		return "", err
	}
	if want.Address == "" {
		return "", errors.New("tunnel address was not provided by the server")
	}
	if want.ListenPort <= 0 {
		return "", errors.New("listen port was not provided by the server")
	}

	// Create once. Errors here are fatal: no interface means no tunnel.
	if _, err := run("ip", "link", "show", Interface); err != nil {
		if out, err := run("ip", "link", "add", "dev", Interface, "type", "wireguard"); err != nil {
			return "", fmt.Errorf("create interface: %s", strings.TrimSpace(out))
		}
	}

	if out, err := run("ip", "addr", "replace", want.Address, "dev", Interface); err != nil {
		return "", fmt.Errorf("set address: %s", strings.TrimSpace(out))
	}

	// Load the key from the file rather than passing it on the command line,
	// where it would appear in the process list.
	if out, err := run("wg", "set", Interface, "private-key", want.PrivateKeyPath,
		"listen-port", strconv.Itoa(want.ListenPort)); err != nil {
		return "", fmt.Errorf("configure interface: %s", strings.TrimSpace(out))
	}

	// Remove peers the server no longer authorises, *before* adding new ones.
	// A revoked device must lose access even if the add step fails.
	if err := prunePeers(want.Peers); err != nil {
		return "", err
	}

	for _, p := range want.Peers {
		args := []string{"set", Interface, "peer", p.DevicePublicKey}
		if len(p.AllowedIPs) > 0 {
			args = append(args, "allowed-ips", strings.Join(p.AllowedIPs, ","))
		}
		if out, err := run("wg", args...); err != nil {
			return "", fmt.Errorf("add peer %s…: %s", short(p.DevicePublicKey), strings.TrimSpace(out))
		}
	}

	if out, err := run("ip", "link", "set", "up", "dev", Interface); err != nil {
		return "", fmt.Errorf("bring interface up: %s", strings.TrimSpace(out))
	}

	// `wg set` programs the crypto but installs NO routes. `wg-quick` normally
	// derives them from allowed-ips; because this agent programs the interface
	// directly, it has to do the same or replies have nowhere to go — the
	// handshake succeeds and application traffic silently dies.
	//
	// This must happen AFTER the link is up: the kernel refuses a route through
	// a device that is down ("Device for nexthop is not up").
	if err := ensureRoutes(want.Peers); err != nil {
		return "", err
	}

	// Verify rather than assume: ask the kernel for the real state.
	if err := verifyUp(); err != nil {
		return "", err
	}
	return Interface, nil
}

// verifyUp confirms the interface exists and is administratively UP.
func verifyUp() error {
	out, err := run("ip", "-o", "link", "show", "dev", Interface)
	if err != nil {
		return fmt.Errorf("interface %s does not exist after bring-up", Interface)
	}
	if !strings.Contains(out, "UP") && !strings.Contains(out, "UNKNOWN") {
		return fmt.Errorf("interface %s is not up: %s", Interface, strings.TrimSpace(out))
	}
	return nil
}

// Down removes the interface entirely, dropping every route with it. Safe to
// call when the interface does not exist.
func Down() error {
	if _, err := run("ip", "link", "show", Interface); err != nil {
		return nil
	}
	// Routes are removed with the device by the kernel; nothing else to undo.
	if out, err := run("ip", "link", "del", "dev", Interface); err != nil {
		return fmt.Errorf("delete interface: %s", strings.TrimSpace(out))
	}
	return nil
}

// IsUp reports live interface state. This is the only thing allowed to answer
// "is the tunnel up?".
func IsUp() bool { return verifyUp() == nil }

func prunePeers(keep []Peer) error {
	allowed := make(map[string]struct{}, len(keep))
	for _, p := range keep {
		allowed[p.DevicePublicKey] = struct{}{}
	}
	out, err := run("wg", "show", Interface, "peers")
	if err != nil {
		return nil // no interface yet: nothing to prune
	}
	for _, k := range strings.Fields(out) {
		if _, ok := allowed[k]; ok {
			continue
		}
		if out, err := run("wg", "set", Interface, "peer", k, "remove"); err != nil {
			return fmt.Errorf("revoke peer %s…: %s", short(k), strings.TrimSpace(out))
		}
	}
	return nil
}

// ensureRoutes guarantees a route to every peer address through the tunnel.
// Idempotent: `ip route replace` updates an existing route rather than stacking
// duplicates, so repeated reconciliation is safe.
func ensureRoutes(peers []Peer) error {
	for _, p := range peers {
		for _, cidr := range p.AllowedIPs {
			_, err := run("ip", "route", "replace", cidr, "dev", Interface)
			if err != nil {
				return fmt.Errorf("route %s via %s: %w", cidr, Interface, err)
			}
		}
	}
	return nil
}

// RoutesPresent reports whether every peer address is routed through the
// interface. Used only for diagnostics and tests.
func RoutesPresent(peers []Peer) bool {
	out, err := run("ip", "route", "show", "dev", Interface)
	if err != nil {
		return false
	}
	for _, p := range peers {
		for _, cidr := range p.AllowedIPs {
			network := strings.TrimSuffix(cidr, "/32")
			if !strings.Contains(out, network) {
				return false
			}
		}
	}
	return true
}

var handshakeRE = regexp.MustCompile(`latest handshake:\s*(.+)`)

// Stats reads per-peer reality from the kernel.
//
// A peer that has never completed a handshake gets a zero time: that is the
// difference between "configured" and "working", and callers must be able to
// see it.
func Stats() ([]PeerStats, error) {
	out, err := run("wg", "show", Interface, "dump")
	if err != nil {
		return nil, fmt.Errorf("read interface state: %s", strings.TrimSpace(out))
	}
	var stats []PeerStats
	for i, line := range strings.Split(strings.TrimSpace(out), "\n") {
		if i == 0 || line == "" {
			continue // first line is the interface itself
		}
		// dump format: pubkey  preshared  endpoint  allowed-ips
		//              latest-handshake  rx  tx  keepalive
		f := strings.Split(line, "\t")
		if len(f) < 7 {
			continue
		}
		rx, _ := strconv.ParseInt(f[5], 10, 64)
		tx, _ := strconv.ParseInt(f[6], 10, 64)
		hs, _ := strconv.ParseInt(f[4], 10, 64)
		var t time.Time
		if hs > 0 {
			t = time.Unix(hs, 0).UTC()
		}
		stats = append(stats, PeerStats{
			DevicePublicKey: f[0],
			LastHandshake:   t,
			TransferRx:      rx,
			TransferTx:      tx,
		})
	}
	return stats, nil
}

// GenerateKey returns a new WireGuard keypair, base64 as the tools expect.
// The device uses this on-device; the private half never leaves.
func GenerateKey() (priv, pub string, err error) {
	out, err := run("wg", "genkey")
	if err != nil {
		return "", "", fmt.Errorf("%w: wg genkey failed", ErrUnsupported)
	}
	priv = strings.TrimSpace(out)
	cmd := exec.Command("wg", "pubkey")
	cmd.Stdin = strings.NewReader(priv + "\n")
	pubOut, err := cmd.Output()
	if err != nil {
		return "", "", fmt.Errorf("derive public key: %w", err)
	}
	return priv, strings.TrimSpace(string(pubOut)), nil
}

func short(k string) string {
	if len(k) > 10 {
		return k[:10]
	}
	return k
}

// PublicKeyFor derives the public key from a private key held in memory.
// Used only for reporting; the private key is not sent anywhere.
func PublicKeyFor(priv string) (string, error) {
	cmd := exec.Command("wg", "pubkey")
	cmd.Stdin = strings.NewReader(priv + "\n")
	out, err := cmd.Output()
	if err != nil {
		return "", fmt.Errorf("derive public key: %w", err)
	}
	return strings.TrimSpace(string(out)), nil
}
