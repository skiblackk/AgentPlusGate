// Command agentplus-gate-agent is the AgentPlus Gate home-network gateway agent.
//
// It runs on the Linux machine that represents your home network and is the only
// thing that can make that gateway appear online: the dashboard shows live
// status strictly as a function of the heartbeats this binary sends.
//
// Subcommands:
//
//	enroll   exchange a single-use token for a long-lived agent credential
//	run      heartbeat loop (this is what systemd starts)
//	status   print local state and the server's view of this gateway
//	doctor   check prerequisites and connectivity
//	logout   remove the local credential (does not revoke the gateway)
//	version  print build information
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/skiblackk/AgentPlusGate/gateway/internal/agent"
	"github.com/skiblackk/AgentPlusGate/gateway/internal/api"
	"github.com/skiblackk/AgentPlusGate/gateway/internal/config"
	"github.com/skiblackk/AgentPlusGate/gateway/internal/logging"
)

const usage = `agentplus-gate-agent — AgentPlus Gate gateway agent

Usage:
  agentplus-gate-agent enroll --token <token> --server <url>
  agentplus-gate-agent run [--log-level debug|info|warn|error]
  agentplus-gate-agent status
  agentplus-gate-agent doctor
  agentplus-gate-agent logout
  agentplus-gate-agent version
`

func main() {
	if len(os.Args) < 2 {
		fmt.Fprint(os.Stderr, usage)
		os.Exit(2)
	}

	var err error
	switch os.Args[1] {
	case "enroll":
		err = cmdEnroll(os.Args[2:])
	case "run":
		err = cmdRun(os.Args[2:])
	case "status":
		err = cmdStatus()
	case "doctor":
		err = cmdDoctor()
	case "logout":
		err = cmdLogout()
	case "version":
		fmt.Printf("agentplus-gate-agent %s\n", agent.Version)
	case "-h", "--help", "help":
		fmt.Print(usage)
	default:
		fmt.Fprintf(os.Stderr, "unknown command %q\n\n%s", os.Args[1], usage)
		os.Exit(2)
	}

	if err != nil {
		logging.Error(err.Error())
		os.Exit(1)
	}
}

func cmdEnroll(args []string) error {
	fs := flag.NewFlagSet("enroll", flag.ExitOnError)
	token := fs.String("token", "", "single-use enrolment token from the dashboard")
	server := fs.String("server", os.Getenv("AGENTPLUS_API_URL"), "Gate server URL")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *server == "" {
		return errors.New("--server (or AGENTPLUS_API_URL) is required")
	}

	res, err := agent.Enroll(*server, *token)
	if err != nil {
		var apiErr *api.APIError
		if errors.As(err, &apiErr) {
			// Surface the server's own wording: it is written for operators.
			return fmt.Errorf("enrolment rejected (%d): %s", apiErr.Status, apiErr.Message)
		}
		return err
	}

	fmt.Printf("Enrolled gateway %s on network %s\n", res.GatewayID, res.NetworkID)
	fmt.Printf("  WireGuard public key : %s\n", res.WGPublic)
	if res.KeyCreated {
		fmt.Printf("  private key          : created at %s (mode 0600, never transmitted)\n", config.KeyPath())
	} else {
		fmt.Printf("  private key          : reused existing %s\n", config.KeyPath())
	}
	fmt.Printf("  credential           : %s (mode 0600)\n", config.StatePath())
	fmt.Printf("  gateway status       : %s\n", res.Status)
	if res.Status == "pending_approval" {
		fmt.Println("\nNext: approve this gateway in the dashboard, then start the agent:")
	} else {
		fmt.Println("\nNext: start the agent:")
	}
	fmt.Println("  sudo systemctl enable --now agentplus-gate-agent")
	return nil
}

func cmdRun(args []string) error {
	fs := flag.NewFlagSet("run", flag.ExitOnError)
	logLevel := fs.String("log-level", "info", "debug|info|warn|error")
	if err := fs.Parse(args); err != nil {
		return err
	}
	logging.SetLevelFromString(*logLevel)

	runner, err := agent.NewRunner()
	if err != nil {
		return err
	}

	// SIGTERM/SIGINT must stop the loop cleanly: systemd sends SIGTERM and a
	// clean exit keeps the journal tidy and lets us log the reason.
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()

	return runner.Run(ctx)
}

func cmdStatus() error {
	rep := agent.Status()
	if !rep.Enrolled {
		if rep.Err != nil {
			return rep.Err
		}
		fmt.Println("Not enrolled. Run: agentplus-gate-agent enroll --token <token> --server <url>")
		return nil
	}

	fmt.Printf("Agent            : %s\n", rep.Version)
	fmt.Printf("Server           : %s\n", rep.ServerURL)
	fmt.Printf("Gateway id       : %s\n", rep.GatewayID)
	fmt.Printf("WireGuard pubkey : %s\n", rep.WGPublicKey)
	if !rep.Reachable {
		fmt.Printf("Server           : UNREACHABLE")
		if rep.Err != nil {
			fmt.Printf(" (%v)", rep.Err)
		}
		fmt.Println()
		return rep.Err
	}
	fmt.Printf("Server           : reachable\n")
	if rep.Err != nil {
		return rep.Err
	}
	fmt.Printf("Reported status  : %s\n", rep.LiveStatus)
	fmt.Printf("Liveness         : %s\n", rep.Liveness)
	return nil
}

func cmdDoctor() error {
	fmt.Println("agentplus-gate-agent doctor")
	fmt.Println("--------------------------")

	state, err := config.Load()
	switch {
	case err != nil:
		fmt.Printf("state      : ERROR %v\n", err)
	case state == nil:
		fmt.Println("state      : not enrolled")
	default:
		fmt.Printf("state      : ok (gateway %s, enrolled %s)\n",
			state.GatewayID, state.EnrolledAt.Format(time.RFC3339))
		fmt.Printf("secret     : present, %d chars (value never printed)\n", len(state.AgentSecret))
	}

	if fi, serr := os.Stat(config.KeyPath()); serr == nil {
		fmt.Printf("privkey    : present, mode %04o\n", fi.Mode().Perm())
		if fi.Mode().Perm()&0o077 != 0 {
			fmt.Println("             WARNING: key is readable by group/other; chmod 600 it")
		}
	} else {
		fmt.Println("privkey    : absent (created on first enrol)")
	}

	if state != nil {
		client := api.New(state.ServerURL)
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		_ = ctx
		if h, herr := client.Health(); herr != nil {
			fmt.Printf("api        : UNREACHABLE (%v)\n", herr)
		} else {
			ok, _ := h["ok"].(bool)
			fmt.Printf("api        : reachable, ok=%v\n", ok)
		}
	}
	return nil
}

func cmdLogout() error {
	state, _ := config.Load()
	if state == nil {
		fmt.Println("Nothing to remove: this host is not enrolled.")
		return nil
	}
	gw := state.GatewayID
	if err := agent.Logout(); err != nil {
		return err
	}
	fmt.Printf("Removed local credential and key for gateway %s.\n", gw)
	fmt.Println("Note: the gateway still exists on the server — revoke it in the dashboard if it should not.")
	return nil
}
