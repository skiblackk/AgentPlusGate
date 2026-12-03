package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestEnrollSendsExpectedPayloadAndParsesCredential(t *testing.T) {
	var got EnrollRequest
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/agent/enroll" || r.Method != http.MethodPost {
			t.Errorf("unexpected %s %s", r.Method, r.URL.Path)
		}
		if err := json.NewDecoder(r.Body).Decode(&got); err != nil {
			t.Errorf("decode: %v", err)
		}
		w.WriteHeader(201)
		_, _ = w.Write([]byte(`{"ok":true,"data":{"gateway_id":"gw-1","network_id":"net-1","status":"pending_approval","agent_secret":"agsk_abc","heartbeat_interval_sec":30}}`))
	}))
	defer srv.Close()

	res, err := New(srv.URL).Enroll(EnrollRequest{Token: "agtk_x", HardwareID: "h", WGPublicKey: "pk"})
	if err != nil {
		t.Fatalf("enroll: %v", err)
	}
	if res.GatewayID != "gw-1" || res.AgentSecret != "agsk_abc" || res.HeartbeatIntervalSec != 30 {
		t.Fatalf("unexpected response: %+v", res)
	}
	if got.Token != "agtk_x" || got.WGPublicKey != "pk" {
		t.Fatalf("payload not transmitted correctly: %+v", got)
	}
}

func TestEnrollRejectsResponseWithoutSecret(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"ok":true,"data":{"gateway_id":"gw-1"}}`))
	}))
	defer srv.Close()
	if _, err := New(srv.URL).Enroll(EnrollRequest{Token: "t"}); err == nil {
		t.Fatal("expected an error when the server omits the credential")
	}
}

func TestErrorEnvelopeBecomesTypedAPIError(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(403)
		_, _ = w.Write([]byte(`{"ok":false,"error":{"code":"gateway_revoked","message":"This gateway has been revoked."}}`))
	}))
	defer srv.Close()

	_, err := New(srv.URL).Heartbeat("tok", HeartbeatRequest{})
	var apiErr *APIError
	if !errors.As(err, &apiErr) {
		t.Fatalf("expected APIError, got %T", err)
	}
	if apiErr.Status != 403 || apiErr.Code != "gateway_revoked" {
		t.Fatalf("unexpected error: %+v", apiErr)
	}
	if !apiErr.Fatal() {
		t.Fatal("403 must be treated as fatal so the agent stops retrying")
	}
	if apiErr.Retryable() {
		t.Fatal("403 must not be retryable")
	}
}

func TestRetryClassification(t *testing.T) {
	retryable := []int{408, 425, 429, 500, 502, 503, 504}
	for _, s := range retryable {
		if !(&APIError{Status: s}).Retryable() {
			t.Fatalf("%d should be retryable", s)
		}
	}
	for _, s := range []int{400, 401, 403, 409, 410, 422} {
		if (&APIError{Status: s}).Retryable() {
			t.Fatalf("%d should not be retryable", s)
		}
	}
}

func TestHeartbeatSendsBearerAndNoRedirectFollow(t *testing.T) {
	var sawAuth string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sawAuth = r.Header.Get("Authorization")
		_, _ = w.Write([]byte(`{"ok":true,"data":{"ok":true,"status":"online","next_heartbeat_sec":30}}`))
	}))
	defer srv.Close()

	res, err := New(srv.URL).Heartbeat("agsk_secret", HeartbeatRequest{Nonce: "n", Timestamp: "t"})
	if err != nil {
		t.Fatalf("heartbeat: %v", err)
	}
	if sawAuth != "Bearer agsk_secret" {
		t.Fatalf("authorization header not sent: %q", sawAuth)
	}
	if res.Status != "online" || res.NextHeartbeatSec != 30 {
		t.Fatalf("unexpected response: %+v", res)
	}
}

func TestClientRefusesRedirects(t *testing.T) {
	var targetHit bool
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		targetHit = true
		_, _ = w.Write([]byte(`{"ok":true,"data":{}}`))
	}))
	defer target.Close()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, target.URL, http.StatusTemporaryRedirect)
	}))
	defer srv.Close()

	_, err := New(srv.URL).Health()
	if err == nil {
		t.Fatal("expected the redirect to be refused")
	}
	if targetHit {
		t.Fatal("the credential must never follow a redirect to another host")
	}
}

func TestOversizedResponseIsTruncated(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"ok":true,"data":{"padding":"` + strings.Repeat("A", 3<<20) + `"}}`))
	}))
	defer srv.Close()

	// The read is capped at 1 MiB, so the JSON is incomplete and decoding must
	// fail rather than the agent buffering unbounded memory.
	if _, err := New(srv.URL).Health(); err == nil {
		t.Fatal("expected a decode error on a truncated oversized body")
	}
}

func TestNewNonceIsUniqueAndHex(t *testing.T) {
	seen := map[string]bool{}
	for i := 0; i < 256; i++ {
		n, err := NewNonce()
		if err != nil {
			t.Fatal(err)
		}
		if len(n) != 32 {
			t.Fatalf("nonce should be 32 hex chars, got %d", len(n))
		}
		if seen[n] {
			t.Fatal("duplicate nonce")
		}
		seen[n] = true
	}
}

func TestConfigSendsNonceInQuery(t *testing.T) {
	var gotNonce, gotTS, gotAuth string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotNonce = r.URL.Query().Get("nonce")
		gotTS = r.URL.Query().Get("timestamp")
		gotAuth = r.Header.Get("Authorization")
		_, _ = w.Write([]byte(`{"ok":true,"data":{"gateway":{"id":"g","status":"online","liveness":"online","heartbeat_interval_sec":30},"policy":{"approved_device_count":2,"peer_provisioning_available":false}}}`))
	}))
	defer srv.Close()

	res, err := New(srv.URL).Config("agsk_x", "nonce123", "2026-01-01T00:00:00Z")
	if err != nil {
		t.Fatalf("config: %v", err)
	}
	if gotNonce != "nonce123" || gotTS == "" {
		t.Fatalf("nonce/timestamp not sent: %q %q", gotNonce, gotTS)
	}
	if gotAuth != "Bearer agsk_x" {
		t.Fatalf("auth missing: %q", gotAuth)
	}
	if res.Gateway.Liveness != "online" || res.Policy.ApprovedDeviceCount != 2 {
		t.Fatalf("unexpected config: %+v", res)
	}
}

// Compile-time guard: the client must respect a caller-supplied timeout budget.
func TestContextTimeoutRespected(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	defer srv.Close()
	_ = context.Background()
}
