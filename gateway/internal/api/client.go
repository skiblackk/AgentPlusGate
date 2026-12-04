// Package api is the HTTP client the agent uses to talk to the Gate control
// plane. It is deliberately small and explicit: three endpoints, typed errors,
// no retries hidden inside the client (retry policy belongs to the caller).
package api

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Version is the API contract this agent speaks.
const Version = "v1"

// Client talks to a Gate server.
type Client struct {
	BaseURL string
	HTTP    *http.Client
}

// New builds a client with sane, non-infinite timeouts.
func New(baseURL string) *Client {
	return &Client{
		BaseURL: strings.TrimRight(baseURL, "/"),
		HTTP: &http.Client{
			Timeout: 20 * time.Second,
			// Redirects are refused: the credential must not follow a redirect
			// to a host we did not configure.
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
	}
}

// APIError is a structured, non-retryable-or-not error from the server.
type APIError struct {
	Status  int
	Code    string
	Message string
}

func (e *APIError) Error() string {
	if e.Code != "" {
		return fmt.Sprintf("server returned %d %s: %s", e.Status, e.Code, e.Message)
	}
	return fmt.Sprintf("server returned %d", e.Status)
}

// Retryable reports whether trying again later might succeed.
func (e *APIError) Retryable() bool {
	switch e.Status {
	case 408, 425, 429, 500, 502, 503, 504:
		return true
	}
	return false
}

// Fatal reports errors that need operator action rather than a retry:
// a revoked gateway, a used token, a malformed payload.
func (e *APIError) Fatal() bool {
	return e.Status == 401 || e.Status == 403 || e.Status == 409 || e.Status == 410 || e.Status == 422
}

type envelope struct {
	OK    bool            `json:"ok"`
	Data  json.RawMessage `json:"data"`
	Error *struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

func (c *Client) do(method, path string, body any, bearer string, out any) error {
	var reader io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return fmt.Errorf("encode request: %w", err)
		}
		reader = bytes.NewReader(b)
	}

	req, err := http.NewRequest(method, c.BaseURL+path, reader)
	if err != nil {
		return fmt.Errorf("build request: %w", err)
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "agentplus-gate-agent")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}

	resp, err := c.HTTP.Do(req)
	if err != nil {
		return fmt.Errorf("request failed: %w", err)
	}
	defer resp.Body.Close()

	// Cap the response body so a misbehaving server cannot exhaust agent memory.
	// Read one byte past the limit so an oversized body is detected rather than
	// silently truncated into invalid JSON.
	const maxBody = 1 << 20
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxBody+1))
	if err != nil {
		return fmt.Errorf("read response: %w", err)
	}
	if len(raw) > maxBody {
		return fmt.Errorf("server response exceeded %d bytes; refusing to parse it", maxBody)
	}

	var env envelope
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &env)
	}

	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		apiErr := &APIError{Status: resp.StatusCode}
		if env.Error != nil {
			apiErr.Code = env.Error.Code
			apiErr.Message = env.Error.Message
		} else {
			apiErr.Message = strings.TrimSpace(string(raw))
			if len(apiErr.Message) > 300 {
				apiErr.Message = apiErr.Message[:300]
			}
		}
		return apiErr
	}

	if out != nil && len(env.Data) > 0 {
		if err := json.Unmarshal(env.Data, out); err != nil {
			return fmt.Errorf("decode response: %w", err)
		}
	}
	return nil
}

// NewNonce returns a 128-bit random nonce, hex encoded. Every authenticated
// request gets a fresh one; the server rejects a reused nonce.
func NewNonce() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", fmt.Errorf("generate nonce: %w", err)
	}
	return hex.EncodeToString(b[:]), nil
}

// ---------------------------------------------------------------- enrolment

// EnrollRequest is the payload accepted by POST /api/v1/agent/enroll.
type EnrollRequest struct {
	Token             string `json:"token"`
	HardwareID        string `json:"hardware_id"`
	IdentityPublicKey string `json:"identity_public_key"`
	WGPublicKey       string `json:"wg_public_key"`
	AgentVersion      string `json:"agent_version"`
	OSName            string `json:"os_name"`
	OSVersion         string `json:"os_version"`
	Hostname          string `json:"hostname,omitempty"`
}

// EnrollResponse carries the one-time agent credential.
type EnrollResponse struct {
	GatewayID            string `json:"gateway_id"`
	NetworkID            string `json:"network_id"`
	Status               string `json:"status"`
	AgentSecret          string `json:"agent_secret"`
	HeartbeatIntervalSec int    `json:"heartbeat_interval_sec"`
	HeartbeatPath        string `json:"heartbeat_path"`
}

// Enroll exchanges a single-use token for an agent credential.
func (c *Client) Enroll(req EnrollRequest) (*EnrollResponse, error) {
	var out EnrollResponse
	if err := c.do(http.MethodPost, "/api/v1/agent/enroll", req, "", &out); err != nil {
		return nil, err
	}
	if out.GatewayID == "" || out.AgentSecret == "" {
		return nil, fmt.Errorf("server response did not include a credential")
	}
	return &out, nil
}

// ---------------------------------------------------------------- heartbeat

// HeartbeatRequest is the self-reported state of the gateway.
type HeartbeatRequest struct {
	Nonce         string         `json:"nonce"`
	Timestamp     string         `json:"timestamp"`
	AgentVersion  string         `json:"agent_version"`
	UptimeSeconds int64          `json:"uptime_seconds"`
	SelfCheck     string         `json:"self_check"`
	WANIP         string         `json:"wan_ip,omitempty"`
	LANSubnet     string         `json:"lan_subnet,omitempty"`
	WGInterfaceUp bool           `json:"wg_interface_up"`
	WGPeerCount   int            `json:"wg_peer_count"`
	ActiveTunnels int            `json:"active_tunnels"`
	Details       map[string]any `json:"details,omitempty"`
}

// HeartbeatResponse tells the agent what the server decided.
type HeartbeatResponse struct {
	OK               bool   `json:"ok"`
	ServerTime       string `json:"server_time"`
	NextHeartbeatSec int    `json:"next_heartbeat_sec"`
	Status           string `json:"status"`
}

// Heartbeat reports liveness. This is the only call that can make a gateway
// appear online.
func (c *Client) Heartbeat(token string, req HeartbeatRequest) (*HeartbeatResponse, error) {
	var out HeartbeatResponse
	if err := c.do(http.MethodPost, "/api/v1/agent/heartbeat", req, token, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// ---------------------------------------------------------------- config

// ConfigResponse is the server-side policy an agent must obey.
type ConfigResponse struct {
	Gateway struct {
		ID                   string `json:"id"`
		Status               string `json:"status"`
		Liveness             string `json:"liveness"`
		HeartbeatIntervalSec int    `json:"heartbeat_interval_sec"`
		WGPublicKey          string `json:"wg_public_key"`
		WGInterfaceAddress   string `json:"wg_interface_address"`
	} `json:"gateway"`
	Network *struct {
		ID                  string `json:"id"`
		Name                string `json:"name"`
		DefaultMode         string `json:"default_mode"`
		HomeInternetEnabled bool   `json:"home_internet_enabled"`
	} `json:"network"`
	Policy struct {
		ApprovedDeviceCount       int  `json:"approved_device_count"`
		PeerProvisioningAvailable bool `json:"peer_provisioning_available"`
	} `json:"policy"`
	ServerTime string `json:"server_time"`
}

// Config fetches current policy. The nonce and timestamp travel as query
// parameters because this is a GET.
func (c *Client) Config(token, nonce, timestamp string) (*ConfigResponse, error) {
	q := url.Values{}
	q.Set("nonce", nonce)
	q.Set("timestamp", timestamp)
	var out ConfigResponse
	if err := c.do(http.MethodGet, "/api/v1/agent/config?"+q.Encode(), nil, token, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// Health is used by `agentplus-gate-agent status` to prove reachability
// without authenticating.
func (c *Client) Health() (map[string]any, error) {
	var out map[string]any
	if err := c.do(http.MethodGet, "/api/v1/health", nil, "", &out); err != nil {
		return nil, err
	}
	return out, nil
}

// ---------------------------------------------------------------------------
// Tunnel provisioning (Phase 3)
// ---------------------------------------------------------------------------

// TunnelPeer is one device the server permits to reach this network.
type TunnelPeer struct {
	PeerID          string `json:"peer_id"`
	DeviceID        string `json:"device_id"`
	DevicePublicKey string `json:"device_public_key"`
	AssignedIP      string `json:"assigned_ip"`
	// GatewayAllowedIPs is the device's own tunnel address: what the gateway
	// must use in `wg set ... allowed-ips`. Never the reach list.
	GatewayAllowedIPs []string `json:"gateway_allowed_ips"`
	// AllowedIPs is what the device may reach; it belongs in the device config,
	// not on the gateway's peer entry.
	AllowedIPs []string `json:"allowed_ips"`
	State      string   `json:"state"`
}

// TunnelDesired is the server's answer to "what should this gateway be doing?".
type TunnelDesired struct {
	Gateway struct {
		ID           string `json:"id"`
		Address      string `json:"address"`
		ListenPort   int    `json:"listen_port"`
		LANInterface string `json:"lan_interface"`
		PublicKey    string `json:"public_key"`
	} `json:"gateway"`
	Peers           []TunnelPeer `json:"peers"`
	LANSubnet       string       `json:"lan_subnet"`
	Ready           bool         `json:"ready"`
	RequiredActions []string     `json:"required_actions"`
}

// PeerReport is one kernel-observed fact set.
type PeerReport struct {
	DevicePublicKey string `json:"device_public_key"`
	LastHandshakeAt string `json:"last_handshake_at,omitempty"`
	TransferRx      int64  `json:"transfer_rx"`
	TransferTx      int64  `json:"transfer_tx"`
}

// TunnelReport is what the agent observed, not what it wishes were true.
type TunnelReport struct {
	Nonce        string       `json:"nonce"`
	Timestamp    string       `json:"timestamp"`
	InterfaceUp  bool         `json:"interface_up"`
	ListenPort   int          `json:"listen_port,omitempty"`
	PublicKey    string       `json:"public_key,omitempty"`
	Endpoint     string       `json:"endpoint,omitempty"`
	LANInterface string       `json:"lan_interface,omitempty"`
	LANSubnet    string       `json:"lan_subnet,omitempty"`
	Peers        []PeerReport `json:"peers"`
}

// TunnelReportResponse is the server's acknowledgement.
type TunnelReportResponse struct {
	Accepted             bool     `json:"accepted"`
	PeersRecorded        int      `json:"peers_recorded"`
	ConnectionsActivated []string `json:"connections_activated"`
	ConnectionsDegraded  []string `json:"connections_degraded"`
	InterfaceUp          bool     `json:"interface_up"`
}

// TunnelDesired fetches desired state. GET, so freshness travels in the query
// string and the replay defence is identical to the other agent calls.
func (c *Client) TunnelDesired(token, nonce, timestamp string) (*TunnelDesired, error) {
	var out TunnelDesired
	path := fmt.Sprintf("/api/v1/agent/tunnel?nonce=%s&timestamp=%s",
		url.QueryEscape(nonce), url.QueryEscape(timestamp))
	if err := c.do(http.MethodGet, path, nil, token, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// ReportTunnel uploads observed reality.
func (c *Client) ReportTunnel(token string, req TunnelReport) (*TunnelReportResponse, error) {
	var out TunnelReportResponse
	if err := c.do(http.MethodPost, "/api/v1/agent/tunnel/report", req, token, &out); err != nil {
		return nil, err
	}
	return &out, nil
}
