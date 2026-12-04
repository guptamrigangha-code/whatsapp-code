package main

import (
	"fmt"
	"os"
	"strings"
)

func defaultAppURL() string {
	if u := os.Getenv("FARCHAT_URL"); u != "" {
		return u
	}
	return "http://127.0.0.1:3000"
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
