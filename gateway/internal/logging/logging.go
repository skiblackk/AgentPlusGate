// Package logging emits structured, line-oriented logs suitable for journald.
//
// Deliberate rule: this package has no way to log a credential. It accepts only
// key/value pairs the caller chooses, and callers are audited to never pass the
// agent secret, the enrolment token, or any private key.
package logging

import (
	"fmt"
	"os"
	"strings"
	"time"
)

// Level controls verbosity.
type Level int

const (
	LevelDebug Level = iota
	LevelInfo
	LevelWarn
	LevelError
)

var current = LevelInfo

// SetLevelFromString parses --log-level.
func SetLevelFromString(s string) {
	switch strings.ToLower(s) {
	case "debug":
		current = LevelDebug
	case "warn":
		current = LevelWarn
	case "error":
		current = LevelError
	default:
		current = LevelInfo
	}
}

func log(level Level, name, msg string, kv ...any) {
	if level < current {
		return
	}
	var b strings.Builder
	b.WriteString(time.Now().UTC().Format(time.RFC3339))
	b.WriteString(" ")
	b.WriteString(name)
	b.WriteString(" ")
	b.WriteString(msg)
	for i := 0; i+1 < len(kv); i += 2 {
		b.WriteString(" ")
		fmt.Fprintf(&b, "%v=%v", kv[i], sanitize(kv[i+1]))
	}
	fmt.Fprintln(os.Stderr, b.String())
}

// sanitize keeps a single log line single-line and bounded.
func sanitize(v any) string {
	s := fmt.Sprintf("%v", v)
	if strings.ContainsAny(s, "\n\r") {
		s = strings.ReplaceAll(strings.ReplaceAll(s, "\n", " "), "\r", " ")
	}
	if len(s) > 400 {
		s = s[:400] + "…"
	}
	return s
}

func Debug(msg string, kv ...any) { log(LevelDebug, "DEBUG", msg, kv...) }
func Info(msg string, kv ...any)  { log(LevelInfo, "INFO", msg, kv...) }
func Warn(msg string, kv ...any)  { log(LevelWarn, "WARN", msg, kv...) }
func Error(msg string, kv ...any) { log(LevelError, "ERROR", msg, kv...) }
