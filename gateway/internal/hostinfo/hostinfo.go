package hostinfo

import (
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

// Info describes the host the agent is running on. Everything here is either
// read-only facts about the machine or values the operator supplied; nothing is
// invented or hardcoded.
type Info struct {
	Hostname     string
	OSName       string
	OSVersion    string
	HardwareID   string
	LANSubnet    string
	LANInterface string
	WANIP        string
}

// Collect gathers host facts. Individual lookups degrade independently: a
// missing /etc/machine-id must not stop the agent from enrolling.
func Collect() Info {
	info := Info{
		OSName:    runtime.GOOS,
		OSVersion: runtime.GOARCH,
	}

	info.Hostname, _ = os.Hostname()

	if id := machineID(); id != "" {
		info.HardwareID = id
	} else {
		// Fall back to a stable structural identifier rather than a random
		// value, so re-enrolment of the same host is recognisable.
		info.HardwareID = "host-" + info.Hostname
	}

	if distro, version := osRelease(); distro != "" {
		info.OSName = distro
		if version != "" {
			info.OSVersion = version + " (" + runtime.GOARCH + ")"
		}
	}

	info.LANInterface, info.LANSubnet = lanInterfaceAndSubnet()
	info.WANIP = wanIP()
	return info
}

// etcDir returns the directory host identity is read from. It is overridable
// only so the test suite can simulate a distinct host; production always reads
// the real /etc.
func etcDir() string {
	if dir := os.Getenv("AGENTPLUS_ETC_DIR"); dir != "" {
		return dir
	}
	return "/etc"
}

// machineID reads the freedesktop machine id, which is what makes re-enrolment
// of the same physical host recognisable.
func machineID() string {
	candidates := []string{
		filepath.Join(etcDir(), "machine-id"),
		"/var/lib/dbus/machine-id",
	}
	for _, p := range candidates {
		if b, err := os.ReadFile(p); err == nil {
			if id := strings.TrimSpace(string(b)); id != "" {
				return id
			}
		}
		// A private test/state directory may exist without a machine-id. Lacking
		// one, fall through to the real host id rather than collapsing every
		// such host into "host-<hostname>".
	}
	return ""
}

// osRelease reads /etc/os-release (the freedesktop standard).
func osRelease() (name, version string) {
	b, err := os.ReadFile(filepath.Join(etcDir(), "os-release"))
	if err != nil {
		return "", ""
	}
	for _, line := range strings.Split(string(b), "\n") {
		key, value, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		value = strings.Trim(strings.TrimSpace(value), `"`)
		switch key {
		case "PRETTY_NAME":
			name = value
		case "VERSION_ID":
			version = value
		}
	}
	return name, version
}

// lanInterfaceAndSubnet returns the name and CIDR of the first usable IPv4
// interface. This is the network the gateway will expose to approved devices,
// so the server stores what the host actually reports rather than guessing.
//
// The tunnel interface itself is skipped: reporting apg0 as "the home LAN"
// would create a tunnel that only reaches the tunnel.
func lanInterfaceAndSubnet() (name, subnet string) {
	ifaces, err := net.Interfaces()
	if err != nil {
		return "", ""
	}
	for _, iface := range ifaces {
		if iface.Flags&net.FlagLoopback != 0 || iface.Flags&net.FlagUp == 0 {
			continue
		}
		if strings.HasPrefix(iface.Name, "apg") || strings.HasPrefix(iface.Name, "wg") {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, addr := range addrs {
			if ipnet, ok := addr.(*net.IPNet); ok && ipnet.IP.To4() != nil {
				ones, _ := ipnet.Mask.Size()
				// Only private ranges count as a home LAN.
				if !ipnet.IP.IsPrivate() {
					continue
				}
				return iface.Name, ipnet.IP.Mask(ipnet.Mask).String() + "/" + itoa(ones)
			}
		}
	}
	return "", ""
}

// wanIP reports the host's own non-loopback IPv4 address. It is NOT a public
// IP lookup: the agent never calls a third-party service to learn its address.
func wanIP() string {
	addrs, err := net.InterfaceAddrs()
	if err != nil {
		return ""
	}
	for _, addr := range addrs {
		if ipnet, ok := addr.(*net.IPNet); ok && !ipnet.IP.IsLoopback() && ipnet.IP.To4() != nil {
			return ipnet.IP.String()
		}
	}
	return ""
}

func itoa(i int) string {
	if i == 0 {
		return "0"
	}
	var b []byte
	for i > 0 {
		b = append([]byte{byte('0' + i%10)}, b...)
		i /= 10
	}
	return string(b)
}

// PublicIP returns this host's public IPv4 address, as seen from outside.
//
// This is the one place the agent contacts a third party. It is unavoidable: a
// machine behind NAT cannot discover its own public address by inspection, and
// the alternative is asking the user to look it up and type it in. Three
// well-known, plain-text services are tried in order; the first answer wins. The
// result is cached for the lifetime of the process because it changes rarely.
//
// If none answer, we return "" and the server reports the endpoint as unknown —
// which is honest and visible, rather than a guessed address that silently
// fails to connect.
var (
	publicIPOnce   sync.Once
	publicIPCached string
)

func PublicIP() string {
	publicIPOnce.Do(func() {
		client := &http.Client{Timeout: 4 * time.Second}
		for _, url := range []string{
			"https://api.ipify.org",
			"https://ifconfig.me/ip",
			"https://icanhazip.com",
		} {
			resp, err := client.Get(url)
			if err != nil {
				continue
			}
			body, err := io.ReadAll(io.LimitReader(resp.Body, 128))
			resp.Body.Close()
			if err != nil {
				continue
			}
			candidate := strings.TrimSpace(string(body))
			if ip := net.ParseIP(candidate); ip != nil && ip.To4() != nil {
				publicIPCached = candidate
				return
			}
		}
	})
	return publicIPCached
}

// Endpoint builds the host:port a client should dial, or "" when the public
// address could not be determined.
func Endpoint(listenPort int) string {
	ip := PublicIP()
	if ip == "" || listenPort <= 0 {
		return ""
	}
	return net.JoinHostPort(ip, itoa(listenPort))
}
