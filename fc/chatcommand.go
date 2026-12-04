package main

import (
	"fmt"
	"strconv"
	"strings"
	"time"
)

// chatCommand handles "/"-commands typed in a group chat, like the old
// WhatsApp bridge did. Returns the answer text for the group.
func chatCommand(c *Client, apiKey string, oc *OpenCode, claim *Claim, text string) string {
	parts := strings.Fields(text)
	cmd := strings.ToLower(parts[0])
	args := parts[1:]

	switch cmd {
	case "/help":
		return "Commands:\n" +
			"/help - this list\n" +
			"/status - current binding for this group\n" +
			"/sessions - list recent opencode sessions\n" +
			"/bind <number or id> - bind this group to a session\n" +
			"/unbind - forget the binding (next prompt creates a fresh session)"

	case "/status":
		if claim.Group.SessionID != nil && *claim.Group.SessionID != "" {
			return fmt.Sprintf("Bound to opencode session %s", *claim.Group.SessionID)
		}
		if id, ok := oc.BoundSession(claim.Message.GroupID); ok {
			return fmt.Sprintf("Bound to opencode session %s", id)
		}
		return "No binding. A session is created automatically on the next prompt and reused afterwards."

	case "/sessions":
		sessions, err := oc.ListSessions(15)
		if err != nil {
			return "fc error: " + err.Error()
		}
		if len(sessions) == 0 {
			return "No opencode sessions yet."
		}
		var b strings.Builder
		b.WriteString("Recent opencode sessions:\n")
		for i, s := range sessions {
			title := s.Title
			if title == "" {
				title = "(untitled)"
			}
			when := ""
			if s.UpdatedAt > 0 {
				when = " · " + time.UnixMilli(s.UpdatedAt).Format("Jan 02 15:04")
			}
			b.WriteString(fmt.Sprintf("%d. %s%s\n   %s\n", i+1, title, when, s.ID))
		}
		b.WriteString("Bind with: /bind <number or id>")
		return b.String()

	case "/bind":
		if len(args) != 1 {
			return "Usage: /bind <number or id>"
		}
		sessions, err := oc.ListSessions(15)
		if err != nil {
			return "fc error: " + err.Error()
		}
		var sessionID string
		if n, err := strconv.Atoi(args[0]); err == nil {
			if n < 1 || n > len(sessions) {
				return fmt.Sprintf("No session number %d. Run /sessions to list them.", n)
			}
			sessionID = sessions[n-1].ID
		} else {
			sessionID = args[0]
			found := false
			for _, s := range sessions {
				if s.ID == sessionID {
					found = true
					break
				}
			}
			if !found {
				return "Unknown session id. Run /sessions to list them."
			}
		}
		oc.Bind(claim.Message.GroupID, sessionID)
		if err := c.setGroupSession(apiKey, claim.Message.GroupID, sessionID); err != nil {
			return "Bound locally, but the server rejected the binding: " + err.Error()
		}
		return fmt.Sprintf("Bound this group to opencode session %s", sessionID)

	case "/unbind":
		bound := false
		if claim.Group.SessionID != nil && *claim.Group.SessionID != "" {
			bound = true
		} else if _, ok := oc.BoundSession(claim.Message.GroupID); ok {
			bound = true
		}
		if !bound {
			return "No binding to remove."
		}
		oc.Unbind(claim.Message.GroupID)
		if err := c.setGroupSession(apiKey, claim.Message.GroupID, ""); err != nil {
			return "Unbound locally, but the server rejected the change: " + err.Error()
		}
		return "Binding removed. The next prompt creates a fresh session."

	default:
		return fmt.Sprintf("Unknown command %s. Try /help.", cmd)
	}
}
