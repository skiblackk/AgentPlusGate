package agent

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/skiblackk/AgentPlusGate/gateway/internal/config"
)

func TestNextBackoffSequence(t *testing.T) {
	base := 30 * time.Second
	got := nextBackoff(0, base)
	if got != base {
		t.Fatalf("first backoff should equal the interval, got %v", got)
	}
	steps := []time.Duration{base, 60 * time.Second, 120 * time.Second, 240 * time.Second, 5 * time.Minute, 5 * time.Minute}
	cur := time.Duration(0)
	for _, want := range steps {
		cur = nextBackoff(cur, base)
		if cur != want {
			t.Fatalf("want %v, got %v", want, cur)
		}
	}
}

func TestNextBackoffNeverExceedsCap(t *testing.T) {
	cur := 30 * time.Second
	for i := 0; i < 100; i++ {
		cur = nextBackoff(cur, 30*time.Second)
		if cur > 5*time.Minute {
			t.Fatalf("backoff exceeded cap: %v", cur)
		}
	}
}

func TestJitterStaysWithinBounds(t *testing.T) {
	d := 60 * time.Second
	for i := 0; i < 500; i++ {
		j := jitter(d)
		if j < d/2 || j >= d+(d/2) {
			t.Fatalf("jitter out of range: %v for %v", j, d)
		}
	}
	if jitter(0) != 0 {
		t.Fatal("jitter(0) should be 0")
	}
}

func TestSleepCtxReturnsFalseOnCancel(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	start := time.Now()
	if sleepCtx(ctx, time.Hour) {
		t.Fatal("expected false when the context is already cancelled")
	}
	if time.Since(start) > time.Second {
		t.Fatal("sleepCtx did not return promptly on cancellation")
	}
}

func TestRunStopsOnFatalServerError(t *testing.T) {
	var calls int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&calls, 1)
		w.WriteHeader(403)
		_, _ = w.Write([]byte(`{"ok":false,"error":{"code":"gateway_revoked","message":"revoked"}}`))
	}))
	defer srv.Close()

	t.Setenv("AGENTPLUS_STATE_DIR", t.TempDir())
	if err := config.Save(&config.State{
		ServerURL:            srv.URL,
		GatewayID:            "gw-1",
		NetworkID:            "net-1",
		AgentSecret:          "agsk_dummy_secret_long_enough_value",
		HeartbeatIntervalSec: 1,
	}); err != nil {
		t.Fatal(err)
	}

	runner, err := NewRunner()
	if err != nil {
		t.Fatalf("runner: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	err = runner.Run(ctx)
	if err == nil {
		t.Fatal("expected a fatal error to be returned so systemd restarts with a clear reason")
	}
	if n := atomic.LoadInt32(&calls); n != 1 {
		t.Fatalf("a fatal error must not be retried; server was called %d times", n)
	}
}

func TestRunRetriesThenSucceeds(t *testing.T) {
	var calls int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := atomic.AddInt32(&calls, 1)
		if n < 3 {
			w.WriteHeader(503)
			_, _ = w.Write([]byte(`{"ok":false,"error":{"code":"unavailable","message":"try later"}}`))
			return
		}
		_, _ = w.Write([]byte(`{"ok":true,"data":{"ok":true,"status":"online","next_heartbeat_sec":1}}`))
	}))
	defer srv.Close()

	t.Setenv("AGENTPLUS_STATE_DIR", t.TempDir())
	if err := config.Save(&config.State{
		ServerURL:            srv.URL,
		GatewayID:            "gw-1",
		NetworkID:            "net-1",
		AgentSecret:          "agsk_dummy_secret_long_enough_value",
		HeartbeatIntervalSec: 1,
	}); err != nil {
		t.Fatal(err)
	}

	runner, err := NewRunner()
	if err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	err = runner.Run(ctx)
	if err != nil {
		t.Fatalf("run returned %v, expected nil after cancellation", err)
	}
	if n := atomic.LoadInt32(&calls); n < 3 {
		t.Fatalf("expected retries before success, got %d calls", n)
	}
}

func TestNewRunnerFailsWhenNotEnrolled(t *testing.T) {
	t.Setenv("AGENTPLUS_STATE_DIR", t.TempDir())
	if _, err := NewRunner(); err == nil {
		t.Fatal("expected NewRunner to fail on a host that is not enrolled")
	}
}

func TestStatusReportsNotEnrolled(t *testing.T) {
	t.Setenv("AGENTPLUS_STATE_DIR", t.TempDir())
	rep := Status()
	if rep.Enrolled {
		t.Fatal("fresh host must report Enrolled=false")
	}
	if rep.Err != nil {
		t.Fatalf("unexpected error: %v", rep.Err)
	}
}
