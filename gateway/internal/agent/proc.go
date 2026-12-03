package agent

import "runtime"

// procStats holds static process facts reported in heartbeats. Kept in its own
// file so the heartbeat loop stays readable.
type procStats struct {
	runtime string
}

func newProcStats() *procStats {
	return &procStats{runtime: runtime.Version()}
}
