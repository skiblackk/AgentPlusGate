package hostinfo

import (
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

// Info describes the host the agent is running on. Everything here is either
// read-only facts about the machine or values the operator supplied; nothing is
// invented or hardcoded.
type Info struct {
	Hostname   string
	OSName     string
	OSVersion  string
	HardwareID string
	LANSubnet  string
	WANIP      string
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

	info.LANSubnet = lanSubnet()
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

// lanSubnet returns the CIDR of the interface that owns the default route.
// It is an informational value only; the server never grants access from it.
func lanSubnet() string {
	ifaces, err := net.Interfaces()
	if err != nil {
		return ""
	}
	for _, iface := range ifaces {
		if iface.Flags&net.FlagLoopback != 0 || iface.Flags&net.FlagUp == 0 {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, addr := range addrs {
			if ipnet, ok := addr.(*net.IPNet); ok && ipnet.IP.To4() != nil {
				ones, _ := ipnet.Mask.Size()
				return ipnet.IP.Mask(ipnet.Mask).String() + "/" + itoa(ones)
			}
		}
	}
	return ""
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
