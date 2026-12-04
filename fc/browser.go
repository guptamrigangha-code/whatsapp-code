package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os/exec"
	"runtime"
	"time"
)

// loginBrowser runs the browser flow: start a local callback server on
// 127.0.0.1, open the app's /cli page, receive the access token, then create
// the API key with it.
func loginBrowser(c *Client) (*Config, error) {
	state, err := randomHex(16)
	if err != nil {
		return nil, err
	}

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, fmt.Errorf("could not open a local port: %w", err)
	}
	defer ln.Close()
	port := ln.Addr().(*net.TCPAddr).Port

	result := make(chan struct {
		accessToken string
		err         error
	}, 1)

	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		// Same-origin policy blocks other sites from posting here, but allow
		// the app origin explicitly for the preflight and the post.
		w.Header().Set("Access-Control-Allow-Origin", c.Base)
		w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		var body struct {
			AccessToken string `json:"accessToken"`
			State       string `json:"state"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		if body.State != state || body.AccessToken == "" {
			http.Error(w, "state mismatch", http.StatusForbidden)
			return
		}
		fmt.Fprintln(w, "ok")
		result <- struct {
			accessToken string
			err         error
		}{body.AccessToken, nil}
	})

	server := &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	go server.Serve(ln)
	defer server.Shutdown(context.Background())

	url := fmt.Sprintf("%s/cli?port=%d&state=%s", c.Base, port, state)
	fmt.Printf("Opening browser: %s\n", url)
	openBrowser(url)
	fmt.Println("Waiting for login in the browser… (Ctrl+C to cancel)")

	select {
	case res := <-result:
		if res.err != nil {
			return nil, res.err
		}
		return finishLogin(c, res.accessToken)
	case <-time.After(5 * time.Minute):
		return nil, errors.New("timed out waiting for the browser login")
	}
}

// loginKey stores an existing API key directly and looks the user up.
func loginKey(c *Client, key string) (*Config, error) {
	me, err := c.me(key)
	if err != nil {
		return nil, fmt.Errorf("api key rejected: %w", err)
	}
	return &Config{AppURL: c.Base, Email: me.Email, UserID: me.ID, APIKey: key}, nil
}

// finishLogin creates the API key from a fresh access token and returns the config.
func finishLogin(c *Client, accessToken string) (*Config, error) {
	me, err := c.me(accessToken)
	if err != nil {
		return nil, fmt.Errorf("could not fetch user: %w", err)
	}
	keyID, fullKey, err := c.createKey(accessToken, "fc-cli")
	if err != nil {
		return nil, fmt.Errorf("could not create api key: %w", err)
	}
	return &Config{
		AppURL:  c.Base,
		Email:   me.Email,
		UserID:  me.ID,
		APIKey:  fullKey,
		KeyID:   keyID,
	}, nil
}

func randomHex(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func openBrowser(url string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", url)
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	_ = cmd.Start()
}
