package main

import "context"

// A Harness is a local backend that answers prompts. fc supports multiple
// harnesses; group mode decides which one a message goes to.
type Harness interface {
	// Name is the harness identifier ("opencode", "ollama", ...).
	Name() string

	// Reply answers one prompt. sessionKey ties prompts to a conversation
	// (the group id), so harnesses can keep per-conversation context.
	Reply(ctx context.Context, sessionKey, prompt string) (string, error)

	// Close releases the harness's resources.
	Close()
}
