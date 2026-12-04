package main

import (
	"context"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

func defaultAppURL() string {
	if u := os.Getenv("FARCHAT_URL"); u != "" {
		return u
	}
	return "http://127.0.0.1:3000"
}

func defaultOpenCodeBin() string {
	if b := os.Getenv("OPENCODE_BIN"); b != "" {
		return expandPath(b)
	}
	home, err := os.UserHomeDir()
	if err == nil {
		return filepath.Join(home, ".opencode/bin/opencode")
	}
	return "opencode"
}

func cmdRun(args []string) error {
	pollMs := 3000
	if v := os.Getenv("POLL_MS"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 100 {
			pollMs = n
		}
	}
	for len(args) > 0 {
		switch {
		case args[0] == "--poll" && len(args) >= 2:
			if n, err := strconv.Atoi(args[1]); err == nil && n > 100 {
				pollMs = n
			}
			args = args[2:]
		default:
			return fmt.Errorf("usage: fc run [--poll MS]")
		}
	}

	cfg, err := loadConfig()
	if err != nil {
		return err
	}
	c := newClient(cfg.AppURL)

	// Harness registry: group mode -> harness. opencode for now; more later.
	harnesses := map[string]Harness{}
	getHarness := func(mode string) (Harness, error) {
		if h, ok := harnesses[mode]; ok {
			return h, nil
		}
		switch mode {
		case "agent":
			h := NewOpenCode(defaultOpenCodeBin(), expandPath(os.Getenv("OPENCODE_DIR")))
			fmt.Println("Starting opencode serve…")
			if err := h.Start(); err != nil {
				return nil, err
			}
			harnesses[mode] = h
			fmt.Println("opencode ready")
			return h, nil
		default:
			return nil, fmt.Errorf("unsupported group mode %q (this fc build supports: agent/opencode)", mode)
		}
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// Groups whose auto-created session was already pushed to the server.
	synced := map[string]bool{}

	fmt.Printf("fc run: polling %s every %dms (Ctrl+C to stop)\n", cfg.AppURL, pollMs)
	for ctx.Err() == nil {
		claim, err := c.claim(cfg.APIKey)
		if err != nil {
			fmt.Fprintln(os.Stderr, "fc: claim failed:", err)
			if !sleepCtx(ctx, pollMs) {
				break
			}
			continue
		}
		if claim == nil {
			if !sleepCtx(ctx, pollMs) {
				break
			}
			continue
		}

		fmt.Printf("[%s] %s: %s\n", claim.Group.Name, claim.Group.Mode, truncate(claim.Message.Content, 80))
		var answer string
		if strings.HasPrefix(strings.TrimSpace(claim.Message.Content), "/") {
			h, herr := getHarness("agent") // commands always talk to opencode
			if herr != nil {
				answer = "fc error: " + herr.Error()
			} else {
				oc := h.(*OpenCode)
				// apply the server-side binding before running the command
				if claim.Group.SessionID != nil && *claim.Group.SessionID != "" {
					oc.Bind(claim.Message.GroupID, *claim.Group.SessionID)
				}
				answer = chatCommand(c, cfg.APIKey, oc, claim, strings.TrimSpace(claim.Message.Content))
			}
		} else {
			h, herr := getHarness(claim.Group.Mode)
			if herr != nil {
				answer = "fc error: " + herr.Error()
			} else {
				oc := h.(*OpenCode)
				// apply the server-side binding before prompting
				if claim.Group.SessionID != nil && *claim.Group.SessionID != "" {
					oc.Bind(claim.Message.GroupID, *claim.Group.SessionID)
				}
				text, rerr := h.Reply(ctx, claim.Message.GroupID, claim.Message.Content)
				if rerr != nil {
					answer = "fc error: " + rerr.Error()
				} else if text == "" {
					answer = "(empty reply from " + h.Name() + ")"
				} else {
					answer = text
				}
				// push auto-created sessions up so the UI can show them
				if claim.Group.SessionID == nil || *claim.Group.SessionID == "" {
					if sid := oc.SessionID(claim.Message.GroupID); sid != "" && !synced[claim.Message.GroupID+"\x00"+sid] {
						if err := c.setGroupSession(cfg.APIKey, claim.Message.GroupID, sid); err != nil {
							fmt.Fprintln(os.Stderr, "fc: could not sync session binding:", err)
						} else {
							synced[claim.Message.GroupID+"\x00"+sid] = true
						}
					}
				}
			}
		}
		if err := c.reply(cfg.APIKey, claim.Message.ID, answer); err != nil {
			fmt.Fprintln(os.Stderr, "fc: reply failed:", err)
		} else {
			fmt.Printf("[%s] replied: %s\n", claim.Group.Name, truncate(answer, 80))
		}
	}

	for _, h := range harnesses {
		h.Close()
	}
	fmt.Println("fc run stopped")
	return nil
}

func sleepCtx(ctx context.Context, ms int) bool {
	select {
	case <-time.After(time.Duration(ms) * time.Millisecond):
		return true
	case <-ctx.Done():
		return false
	}
}

func cmdLogin(args []string) error {
	appURL := defaultAppURL()
	var keyFlag string
	for len(args) > 0 {
		switch {
		case args[0] == "--app" && len(args) >= 2:
			appURL = args[1]
			args = args[2:]
		case strings.HasPrefix(args[0], "--app="):
			appURL = strings.TrimPrefix(args[0], "--app=")
			args = args[1:]
		case args[0] == "--key" && len(args) >= 2:
			keyFlag = args[1]
			args = args[2:]
		case strings.HasPrefix(args[0], "--key="):
			keyFlag = strings.TrimPrefix(args[0], "--key=")
			args = args[1:]
		default:
			return fmt.Errorf("usage: fc login [--app URL] [--key API_KEY]")
		}
	}

	c := newClient(appURL)

	var cfg *Config
	var err error
	if keyFlag != "" {
		cfg, err = loginKey(c, keyFlag)
	} else {
		cfg, err = loginBrowser(c)
	}
	if err != nil {
		return err
	}
	return saveAndReport(cfg)
}

func saveAndReport(cfg *Config) error {
	if err := saveConfig(cfg); err != nil {
		return fmt.Errorf("could not save config: %w", err)
	}
	prefix := cfg.APIKey
	if len(prefix) > 12 {
		prefix = prefix[:12] + "…"
	}
	fmt.Printf("Logged in as %s\nAPI key %s saved to config\n", cfg.Email, prefix)
	return nil
}

func cmdLogout(_ []string) error {
	cfg, err := loadConfig()
	if err != nil {
		return err
	}
	c := newClient(cfg.AppURL)

	// Best effort: mint a fresh access token and revoke the stored key.
	revoked := false
	if cfg.RefreshToken != "" && cfg.KeyID != "" {
		accessToken, newRefresh, rerr := c.refresh(cfg.RefreshToken)
		if rerr == nil {
			cfg.RefreshToken = newRefresh
			_ = saveConfig(cfg) // keep the rotated token for later runs
			if rerr := c.revokeKey(accessToken, cfg.KeyID); rerr == nil {
				revoked = true
			}
		}
	}
	if err := clearConfig(); err != nil {
		return fmt.Errorf("could not clear config: %w", err)
	}
	if revoked {
		fmt.Println("Logged out. API key revoked.")
	} else {
		fmt.Println("Logged out locally. The API key could not be revoked automatically — remove it in the web UI at /keys.")
	}
	return nil
}

func cmdWhoami(_ []string) error {
	cfg, err := loadConfig()
	if err != nil {
		return err
	}
	c := newClient(cfg.AppURL)
	works, err := c.keyWorks(cfg.APIKey)
	if err != nil {
		return fmt.Errorf("could not reach %s: %w", cfg.AppURL, err)
	}
	state := "valid"
	if !works {
		state = "revoked or invalid"
	}
	prefix := cfg.APIKey
	if len(prefix) > 12 {
		prefix = prefix[:12] + "…"
	}
	fmt.Printf("Logged in as %s at %s\nAPI key %s (%s)\n", cfg.Email, cfg.AppURL, prefix, state)
	return nil
}
