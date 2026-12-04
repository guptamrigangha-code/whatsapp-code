package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

// OpenCode is the opencode harness: it spawns `opencode serve` on 127.0.0.1,
// keeps one opencode session per group, prompts it and waits for the final
// text via the SSE event stream. The server password lives in memory only.
type OpenCode struct {
	binPath string
	dir     string

	url     string
	auth    string
	cmd     *exec.Cmd

	sseCtx    context.Context
	sseCancel context.CancelFunc

	mu       sync.Mutex
	sessions map[string]string // group id -> opencode session id
	lastText map[string]string // session id -> latest assistant text
	waiters  map[string]chan string

	client *http.Client
}

var passwordRe = regexp.MustCompile(`^server password (\S+)`)

func NewOpenCode(binPath, dir string) *OpenCode {
	sseCtx, cancel := context.WithCancel(context.Background())
	return &OpenCode{
		binPath:   binPath,
		dir:       dir,
		sseCtx:    sseCtx,
		sseCancel: cancel,
		sessions:  map[string]string{},
		lastText:  map[string]string{},
		waiters:   map[string]chan string{},
		client:    &http.Client{Timeout: 30 * time.Second},
	}
}

func (o *OpenCode) Name() string { return "opencode" }

// Start spawns opencode serve and waits until its API answers.
func (o *OpenCode) Start() error {
	port, err := freePort()
	if err != nil {
		return err
	}

	o.cmd = exec.Command(o.binPath, "serve", "--hostname", "127.0.0.1", "--port", fmt.Sprint(port))
	stdout, err := o.cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := o.cmd.Start(); err != nil {
		return fmt.Errorf("could not start %s: %w", o.binPath, err)
	}

	passwordCh := make(chan string, 1)
	go func() {
		scanner := bufio.NewScanner(stdout)
		for scanner.Scan() {
			if m := passwordRe.FindStringSubmatch(scanner.Text()); m != nil {
				passwordCh <- m[1]
				break
			}
		}
		io.Copy(io.Discard, stdout) // drain so the child never blocks
	}()

	died := make(chan error, 1)
	go func() { died <- o.cmd.Wait() }()

	var password string
	select {
	case password = <-passwordCh:
	case <-time.After(20 * time.Second):
		o.cmd.Process.Kill()
		return errors.New("opencode serve did not print its password in time")
	case err := <-died:
		return fmt.Errorf("opencode serve exited early: %v", err)
	}

	o.url = fmt.Sprintf("http://127.0.0.1:%d", port)
	o.auth = "Basic " + base64.StdEncoding.EncodeToString([]byte("opencode:"+password))

	// wait for the API to answer /api/info
	deadline := time.Now().Add(30 * time.Second)
	for {
		req, _ := http.NewRequest("GET", o.url+"/api/info", nil)
		req.Header.Set("Authorization", o.auth)
		res, err := o.client.Do(req)
		if err == nil {
			res.Body.Close()
			if res.StatusCode < 400 {
				break
			}
		}
		if time.Now().After(deadline) {
			o.cmd.Process.Kill()
			return fmt.Errorf("opencode api at %s not ready after 30s", o.url)
		}
		time.Sleep(250 * time.Millisecond)
	}

	go o.subscribeEvents()
	return nil
}

func (o *OpenCode) Close() {
	o.sseCancel()
	if o.cmd != nil && o.cmd.Process != nil {
		o.cmd.Process.Signal(os.Interrupt)
		done := make(chan struct{})
		go func() { o.cmd.Wait(); close(done) }()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			o.cmd.Process.Kill()
		}
	}
}

func (o *OpenCode) request(ctx context.Context, method, path string, body any) (json.RawMessage, error) {
	var reader io.Reader
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		reader = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, o.url+path, reader)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", o.auth)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := o.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	if err != nil {
		return nil, err
	}
	if res.StatusCode >= 400 {
		return nil, fmt.Errorf("%s %s -> %d %s", method, path, res.StatusCode, truncate(string(data), 200))
	}
	return json.RawMessage(data), nil
}

func (o *OpenCode) sessionFor(groupID, groupName string) (string, error) {
	o.mu.Lock()
	if id, ok := o.sessions[groupID]; ok {
		o.mu.Unlock()
		return id, nil
	}
	o.mu.Unlock()

	body := map[string]any{"title": groupName}
	if o.dir != "" {
		body["location"] = map[string]string{"directory": o.dir}
	}
	raw, err := o.request(context.Background(), "POST", "/api/session", body)
	if err != nil {
		return "", err
	}
	var created struct {
		ID   string `json:"id"`
		Data struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.Unmarshal(raw, &created); err != nil {
		return "", fmt.Errorf("could not create opencode session: %s", truncate(string(raw), 200))
	}
	id := created.ID
	if id == "" {
		id = created.Data.ID // API may wrap the payload in a single "data" key
	}
	if id == "" {
		return "", fmt.Errorf("could not create opencode session: %s", truncate(string(raw), 200))
	}
	o.mu.Lock()
	o.sessions[groupID] = id
	o.mu.Unlock()
	return id, nil
}

// Reply prompts the group's opencode session and waits for the execution end.
func (o *OpenCode) Reply(ctx context.Context, sessionKey, prompt string) (string, error) {
	sessionID, err := o.sessionFor(sessionKey, sessionKey)
	if err != nil {
		return "", err
	}

	outcome := make(chan string, 1)
	o.mu.Lock()
	o.lastText[sessionID] = ""
	o.waiters[sessionID] = outcome
	o.mu.Unlock()

	if _, err := o.request(ctx, "POST", "/api/session/"+sessionID+"/prompt", map[string]string{"text": prompt}); err != nil {
		o.mu.Lock()
		delete(o.waiters, sessionID)
		o.mu.Unlock()
		return "", err
	}

	timer := time.NewTimer(15 * time.Minute)
	defer timer.Stop()
	select {
	case <-outcome:
	case <-timer.C:
		o.mu.Lock()
		delete(o.waiters, sessionID)
		o.mu.Unlock()
		return "", errors.New("opencode execution timed out after 15m")
	case <-ctx.Done():
		o.mu.Lock()
		delete(o.waiters, sessionID)
		o.mu.Unlock()
		return "", ctx.Err()
	}

	o.mu.Lock()
	text := o.lastText[sessionID]
	o.mu.Unlock()
	if text == "" {
		return o.fetchAssistantText(sessionID)
	}
	return text, nil
}

/** Latest assistant text via the message API (fallback when SSE was missed). */
func (o *OpenCode) fetchAssistantText(sessionID string) (string, error) {
	raw, err := o.request(context.Background(), "GET", "/api/session/"+sessionID+"/message", nil)
	if err != nil {
		return "", err
	}
	var items []struct {
		Role    string `json:"role"`
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
	}
	if err := json.Unmarshal(raw, &items); err != nil {
		// the API may wrap the list in a single "data" key
		var wrapped struct {
			Data json.RawMessage `json:"data"`
		}
		if werr := json.Unmarshal(raw, &wrapped); werr != nil || len(wrapped.Data) == 0 {
			return "", err
		}
		if err := json.Unmarshal(wrapped.Data, &items); err != nil {
			return "", err
		}
	}
	for i := len(items) - 1; i >= 0; i-- {
		if items[i].Role != "assistant" {
			continue
		}
		var b strings.Builder
		for _, c := range items[i].Content {
			if c.Type == "text" {
				b.WriteString(c.Text)
			}
		}
		if b.Len() > 0 {
			return b.String(), nil
		}
	}
	return "", nil
}

// subscribeEvents reads the SSE stream and dispatches execution outcomes.
func (o *OpenCode) subscribeEvents() {
	for o.sseCtx.Err() == nil {
		if err := o.readSSE(); err != nil && o.sseCtx.Err() == nil {
			select {
			case <-time.After(2 * time.Second):
			case <-o.sseCtx.Done():
				return
			}
		}
	}
}

func (o *OpenCode) readSSE() error {
	req, err := http.NewRequestWithContext(o.sseCtx, "GET", o.url+"/api/event", nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", o.auth)
	req.Header.Set("Accept", "text/event-stream")
	res, err := (&http.Client{}).Do(req) // no timeout: stream stays open
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode >= 400 {
		return fmt.Errorf("sse status %d", res.StatusCode)
	}

	scanner := bufio.NewScanner(res.Body)
	scanner.Buffer(make([]byte, 0, 64*1024), 4<<20)
	var block strings.Builder
	for scanner.Scan() {
		line := scanner.Text()
		if line == "" {
			if block.Len() > 0 {
				o.handleSSEBlock(block.String())
				block.Reset()
			}
			continue
		}
		block.WriteString(line)
		block.WriteByte('\n')
	}
	return scanner.Err()
}

func (o *OpenCode) handleSSEBlock(block string) {
	for _, line := range strings.Split(block, "\n") {
		if !strings.HasPrefix(line, "data: ") {
			continue
		}
		var event struct {
			Type string `json:"type"`
			Data struct {
				SessionID string `json:"sessionID"`
				Text      string `json:"text"`
			} `json:"data"`
		}
		if err := json.Unmarshal([]byte(line[6:]), &event); err != nil {
			continue
		}
		if event.Type == "" || event.Data.SessionID == "" {
			continue
		}
		switch event.Type {
		case "session.text.ended":
			if event.Data.Text != "" {
				o.mu.Lock()
				o.lastText[event.Data.SessionID] = event.Data.Text
				o.mu.Unlock()
			}
		case "session.execution.succeeded", "session.execution.failed", "session.execution.interrupted":
			o.mu.Lock()
			ch := o.waiters[event.Data.SessionID]
			delete(o.waiters, event.Data.SessionID)
			o.mu.Unlock()
			if ch != nil {
				ch <- event.Type
			}
		}
	}
}

func freePort() (int, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	defer ln.Close()
	return ln.Addr().(*net.TCPAddr).Port, nil
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "…"
}

// expandPath resolves a leading ~ in a path.
func expandPath(p string) string {
	if p == "~" || strings.HasPrefix(p, "~/") {
		home, err := os.UserHomeDir()
		if err == nil {
			return filepath.Join(home, strings.TrimPrefix(p, "~"))
		}
	}
	return p
}
