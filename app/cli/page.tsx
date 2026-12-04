"use client";

import { useEffect, useRef, useState } from "react";
import { getAccessToken, silentRefresh } from "../../lib/client.ts";

/**
 * /cli: hand the CLI a short-lived access token so it can create its own API
 * key. The CLI starts a local callback server and passes ?port= and ?state=.
 * This page must only ever send the token to 127.0.0.1.
 */
export default function CliAuthPage() {
  const [status, setStatus] = useState<"waiting" | "done" | "error">("waiting");
  const [message, setMessage] = useState("");
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;

    const params = new URLSearchParams(window.location.search);
    const port = params.get("port");
    const state = params.get("state");

    if (!port || !state || !/^\d{1,5}$/.test(port)) {
      setStatus("error");
      setMessage("Missing or invalid port/state parameters.");
      return;
    }

    (async () => {
      // token lives in memory only: a fresh load silently refreshes first
      let token = getAccessToken();
      if (!token) token = await silentRefresh();
      if (!token) {
        window.location.href = `/login?next=${encodeURIComponent(window.location.href)}`;
        return;
      }

      const res = await fetch(`http://127.0.0.1:${port}/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accessToken: token, state }),
      });
      if (!res.ok) throw new Error(`callback replied ${res.status}`);
      setStatus("done");
      setMessage("fc is now logged in. You can close this tab and return to the terminal.");
    })().catch(() => {
      setStatus("error");
      setMessage("Could not reach the CLI on 127.0.0.1. Is `fc login` still running?");
    });
  }, []);

  return (
    <main className="auth-wrap">
      <div className="auth-card">
        <div className="auth-brand">Farchat</div>
        <h1>CLI login</h1>
        {status === "waiting" && <p>Handing your session to fc…</p>}
        {status === "done" && <p className="ok">{message}</p>}
        {status === "error" && (
          <p className="error-box" role="alert">
            {message}
          </p>
        )}
        <p>
          <a href="/chat">Back to chats</a>
        </p>
      </div>
    </main>
  );
}
