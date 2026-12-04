package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Client talks to the Farchat app's HTTP API.
type Client struct {
	Base string
	HTTP *http.Client
}

func newClient(appURL string) *Client {
	return &Client{
		Base: strings.TrimRight(appURL, "/"),
		HTTP: &http.Client{Timeout: 20 * time.Second},
	}
}

// apiError carries the server's error message.
type apiError struct {
	Status int
	Body   string
}

func (e *apiError) Error() string {
	msg := strings.TrimSpace(e.Body)
	if msg == "" {
		return fmt.Sprintf("http %d", e.Status)
	}
	return fmt.Sprintf("http %d: %s", e.Status, msg)
}

func (c *Client) do(method, path string, body any, headers map[string]string) (*http.Response, error) {
	var reader io.Reader
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		reader = bytes.NewReader(data)
	}
	req, err := http.NewRequest(method, c.Base+path, reader)
	if err != nil {
		return nil, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := c.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	if res.StatusCode >= 400 {
		data, _ := io.ReadAll(io.LimitReader(res.Body, 4096))
		res.Body.Close()
		return nil, &apiError{Status: res.StatusCode, Body: string(data)}
	}
	return res, nil
}

// refreshCookie extracts the rotating wb_refresh cookie from a response.
func refreshCookie(res *http.Response) string {
	raw := res.Header.Get("Set-Cookie")
	if raw == "" {
		return ""
	}
	parts := strings.SplitN(raw, ";", 2)[0]
	kv := strings.SplitN(parts, "=", 2)
	if len(kv) != 2 || kv[0] != "wb_refresh" {
		return ""
	}
	val, err := url.QueryUnescape(kv[1])
	if err != nil {
		return kv[1]
	}
	return val
}

type user struct {
	ID    string `json:"id"`
	Email string `json:"email"`
}

func (c *Client) login(email, password string) (user, string, string, error) {
	var out struct {
		User        user   `json:"user"`
		AccessToken string `json:"accessToken"`
	}
	res, err := c.do("POST", "/api/auth/login", map[string]string{"email": email, "password": password}, nil)
	if err != nil {
		return out.User, "", "", err
	}
	defer res.Body.Close()
	if err := json.NewDecoder(res.Body).Decode(&out); err != nil {
		return out.User, "", "", err
	}
	return out.User, out.AccessToken, refreshCookie(res), nil
}

func (c *Client) refresh(refreshToken string) (accessToken, newRefresh string, err error) {
	res, err := c.do("POST", "/api/auth/refresh", nil, map[string]string{
		"Cookie": "wb_refresh=" + url.QueryEscape(refreshToken),
	})
	if err != nil {
		return "", "", err
	}
	defer res.Body.Close()
	var out struct {
		AccessToken string `json:"accessToken"`
	}
	if err := json.NewDecoder(res.Body).Decode(&out); err != nil {
		return "", "", err
	}
	return out.AccessToken, refreshCookie(res), nil
}

func (c *Client) createKey(accessToken, name string) (keyID, fullKey string, err error) {
	res, err := c.do("POST", "/api/keys", map[string]string{"name": name}, map[string]string{
		"Authorization": "Bearer " + accessToken,
	})
	if err != nil {
		return "", "", err
	}
	defer res.Body.Close()
	var out struct {
		Key struct {
			ID string `json:"id"`
		} `json:"key"`
		APIKey string `json:"apiKey"`
	}
	if err := json.NewDecoder(res.Body).Decode(&out); err != nil {
		return "", "", err
	}
	if out.APIKey == "" {
		return "", "", errors.New("server did not return an api key")
	}
	return out.Key.ID, out.APIKey, nil
}

func (c *Client) revokeKey(accessToken, keyID string) error {
	res, err := c.do("DELETE", "/api/keys/"+keyID, nil, map[string]string{
		"Authorization": "Bearer " + accessToken,
	})
	if err != nil {
		return err
	}
	res.Body.Close()
	return nil
}

func (c *Client) me(token string) (user, error) {
	res, err := c.do("GET", "/api/me", nil, map[string]string{
		"Authorization": "Bearer " + token,
	})
	if err != nil {
		return user{}, err
	}
	defer res.Body.Close()
	var out struct {
		User user `json:"user"`
	}
	if err := json.NewDecoder(res.Body).Decode(&out); err != nil {
		return user{}, err
	}
	return out.User, nil
}

// Claim is one pending message handed to the runner.
type Claim struct {
	Message struct {
		ID        string `json:"id"`
		GroupID   string `json:"groupId"`
		Content   string `json:"content"`
		CreatedAt int64  `json:"createdAt"`
	} `json:"message"`
	Group struct {
		ID        string  `json:"id"`
		Name      string  `json:"name"`
		Mode      string  `json:"mode"`
		SessionID *string `json:"sessionId"`
	} `json:"group"`
}

// claim fetches the next pending message for this API key, or nil if none.
func (c *Client) claim(apiKey string) (*Claim, error) {
	res, err := c.do("GET", "/api/runner/claim", nil, map[string]string{
		"Authorization": "Bearer " + apiKey,
	})
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	var out Claim
	if err := json.NewDecoder(res.Body).Decode(&out); err != nil {
		return nil, err
	}
	if out.Message.ID == "" {
		return nil, nil
	}
	return &out, nil
}

// reply posts the answer for a claimed message.
func (c *Client) reply(apiKey, messageID, content string) error {
	res, err := c.do("POST", "/api/runner/reply", map[string]string{
		"messageId": messageID,
		"content":   content,
	}, map[string]string{
		"Authorization": "Bearer " + apiKey,
	})
	if err != nil {
		return err
	}
	res.Body.Close()
	return nil
}

// setGroupSession binds (or, with "", clears) a group's harness session on
// the server. The server is the source of truth for bindings.
func (c *Client) setGroupSession(apiKey, groupID, sessionID string) error {
	body := map[string]any{"sessionId": nil}
	if sessionID != "" {
		body["sessionId"] = sessionID
	}
	res, err := c.do("POST", "/api/groups/"+groupID+"/session", body, map[string]string{
		"Authorization": "Bearer " + apiKey,
	})
	if err != nil {
		return err
	}
	res.Body.Close()
	return nil
}

// keyWorks probes the runner endpoint: an API key that can claim is valid.
func (c *Client) keyWorks(apiKey string) (bool, error) {
	res, err := c.do("GET", "/api/runner/claim", nil, map[string]string{
		"Authorization": "Bearer " + apiKey,
	})
	if err != nil {
		var ae *apiError
		if errors.As(err, &ae) && ae.Status == 401 {
			return false, nil
		}
		return false, err
	}
	res.Body.Close()
	return true, nil
}
