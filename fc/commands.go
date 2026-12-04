package main

import (
	"bufio"
	"fmt"
	"os"
	"strings"

	"golang.org/x/term"
)

func defaultAppURL() string {
	if u := os.Getenv("FARCHAT_URL"); u != "" {
		return u
	}
	return "http://127.0.0.1:3000"
}

// stdin is shared across prompts so buffered input is not lost between reads.
var stdin = bufio.NewReader(os.Stdin)

// prompt reads a line from stdin; hidden=true masks input on a terminal.
func prompt(label string, hidden bool) (string, error) {
	fmt.Print(label + ": ")
	if hidden && term.IsTerminal(int(os.Stdin.Fd())) {
		b, err := term.ReadPassword(int(os.Stdin.Fd()))
		fmt.Println()
		return strings.TrimSpace(string(b)), err
	}
	line, err := stdin.ReadString('\n')
	if err != nil && line == "" {
		return "", err
	}
	return strings.TrimSpace(line), nil
}

func cmdLogin(args []string) error {
	appURL := defaultAppURL()
	if len(args) >= 2 && args[0] == "--app" {
		appURL = args[1]
		args = args[2:]
	} else if len(args) == 1 && strings.HasPrefix(args[0], "--app=") {
		appURL = strings.TrimPrefix(args[0], "--app=")
	}
	if len(args) > 0 {
		return fmt.Errorf("usage: fc login [--app URL]")
	}

	email, err := prompt("Email", false)
	if err != nil {
		return err
	}
	password, err := prompt("Password", true)
	if err != nil {
		return err
	}
	if email == "" || password == "" {
		return fmt.Errorf("email and password required")
	}

	c := newClient(appURL)
	u, accessToken, refreshToken, err := c.login(email, password)
	if err != nil {
		return fmt.Errorf("login failed: %w", err)
	}

	keyID, fullKey, err := c.createKey(accessToken, "fc-cli")
	if err != nil {
		return fmt.Errorf("could not create api key: %w", err)
	}

	cfg := &Config{
		AppURL:       appURL,
		Email:        u.Email,
		UserID:       u.ID,
		APIKey:       fullKey,
		KeyID:        keyID,
		RefreshToken: refreshToken,
	}
	if err := saveConfig(cfg); err != nil {
		return fmt.Errorf("could not save config: %w", err)
	}

	prefix := fullKey
	if len(prefix) > 12 {
		prefix = prefix[:12] + "…"
	}
	fmt.Printf("Logged in as %s\nAPI key %s saved to config (full key shown once here: %s)\n", u.Email, prefix, fullKey)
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
