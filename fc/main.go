// fc is the Farchat CLI: talk to your Farchat app from the local computer.
package main

import (
	"fmt"
	"os"
)

const version = "0.1.0"

func main() {
	args := os.Args[1:]
	cmd := "help"
	if len(args) > 0 {
		cmd = args[0]
		args = args[1:]
	}

	var err error
	switch cmd {
	case "login":
		err = cmdLogin(args)
	case "logout":
		err = cmdLogout(args)
	case "run":
		err = cmdRun(args)
	case "whoami":
		err = cmdWhoami(args)
	case "version", "--version":
		fmt.Println("fc " + version)
	case "help", "--help", "-h":
		usage()
	default:
		fmt.Fprintf(os.Stderr, "fc: unknown command %q\n\n", cmd)
		usage()
		os.Exit(2)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "fc:", err)
		os.Exit(1)
	}
}

func usage() {
	fmt.Print(`fc - Farchat CLI

Usage:
  fc login   [--app URL] [--key API_KEY]
                            log in via the browser, or store an API key directly
  fc run     [--poll MS]    claim group messages and answer them with opencode
  fc logout                revoke the stored API key and clear the config
  fc whoami                show who you are logged in as
  fc version               print the version

The app URL defaults to $FARCHAT_URL or http://127.0.0.1:3000.
OPENCODE_BIN (default ~/.opencode/bin/opencode) and OPENCODE_DIR configure the
opencode harness. POLL_MS sets the claim poll interval (default 3000).
Config lives in ~/.config/fc/config.json (mode 0600).
`)
}
