"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api, logout } from "../../lib/client.ts";

type ApiKey = {
  id: string;
  name: string;
  prefix: string;
  lastUsedAt: number | null;
  createdAt: number;
  revokedAt: number | null;
};

export default function KeysPage() {
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [name, setName] = useState("");
  const [created, setCreated] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // sheet grows out of the create button: origin captured from its position
  const [origin, setOrigin] = useState("50% 50%");
  const createBtnRef = useRef<HTMLButtonElement | null>(null);
  const copyBtnRef = useRef<HTMLButtonElement | null>(null);
  const keyTextRef = useRef<HTMLElement | null>(null);

  const load = useCallback(async () => {
    const res = await api("/api/keys");
    if (!res.ok) return;
    const data = await res.json();
    setKeys(data.keys ?? []);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function createKey(e: React.FormEvent) {
    e.preventDefault();
    const rect = createBtnRef.current?.getBoundingClientRect();
    if (rect) {
      setOrigin(
        `${Math.round(rect.left + rect.width / 2)}px ${Math.round(rect.top)}px`
      );
    }
    setBusy(true);
    try {
      const res = await api("/api/keys", {
        method: "POST",
        body: JSON.stringify({ name: name.trim() || "default" }),
      });
      if (res.ok) {
        const data = await res.json();
        setCreated(data.apiKey);
        setCopied(false);
        setName("");
        setError("");
        load();
      } else {
        const data = await res.json().catch(() => null);
        setError(data?.error ?? "could not create key");
      }
    } finally {
      setBusy(false);
    }
  }

  function closeSheet() {
    // exit along the same path the sheet entered on
    setClosing(true);
    window.setTimeout(() => {
      setCreated(null);
      setClosing(false);
    }, 220);
  }

  useEffect(() => {
    if (!created) return;
    copyBtnRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeSheet();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [created]);

  async function copyKey() {
    if (!created) return;
    let ok = false;
    try {
      await navigator.clipboard.writeText(created);
      ok = true;
    } catch {
      // fallback for non-secure contexts
      const el = keyTextRef.current;
      if (el) {
        const range = document.createRange();
        range.selectNodeContents(el);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        ok = document.execCommand("copy");
        sel?.removeAllRanges();
      }
    }
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  }

  async function revoke(id: string) {
    const res = await api(`/api/keys/${id}`, { method: "DELETE" });
    if (res.ok) load();
  }

  return (
    <div>
      <header className="topbar">
        <span className="brand">Group Chat</span>
        <nav className="topnav" aria-label="Primary">
          <Link href="/chat">Chats</Link>
          <Link href="/keys" aria-current="page">
            API Keys
          </Link>
        </nav>
        <span className="spacer" />
        <button className="secondary" onClick={logout}>
          Log out
        </button>
      </header>
      <main className="page-wrap">
        <h1 className="page-title">API Keys</h1>
        <p className="page-intro">
          API keys authenticate the runner and other programmatic clients
          (<code>Authorization: Bearer wbk_…</code>). The full key is shown only
          once, when you create it.
        </p>
        <form className="new-key-row" onSubmit={createKey}>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Key name (optional)"
            maxLength={80}
            aria-label="Key name"
          />
          <button type="submit" ref={createBtnRef} disabled={busy}>
            {busy ? "Creating…" : "Create key"}
          </button>
        </form>
        <div className="key-list">
          {keys.map((k) => (
            <div
              className={`key-item${k.revokedAt ? " revoked" : ""}`}
              key={k.id}
            >
              <span className="prefix">{k.prefix}…</span>
              <span className="key-name">{k.name}</span>
              <span className="grow" />
              <span className="when">
                {k.revokedAt
                  ? `revoked ${new Date(k.revokedAt).toLocaleDateString()}`
                  : k.lastUsedAt
                    ? `last used ${new Date(k.lastUsedAt).toLocaleDateString()}`
                    : `created ${new Date(k.createdAt).toLocaleDateString()}`}
              </span>
              {!k.revokedAt && (
                <button
                  className="danger"
                  onClick={() => revoke(k.id)}
                  aria-label={`Revoke key ${k.name}`}
                >
                  Revoke
                </button>
              )}
            </div>
          ))}
        </div>
        {keys.length === 0 && <div className="empty">No API keys yet.</div>}
        {error && (
          <div className="error-box" role="alert" style={{ marginTop: "1rem" }}>
            {error}
          </div>
        )}
      </main>
      {created && (
        <div
          className="sheet-scrim"
          data-closing={closing}
          onClick={closeSheet}
        >
          <div
            className="key-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="key-sheet-title"
            style={{ transformOrigin: origin }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="key-sheet-title">API key created</h2>
            <p className="sheet-sub">
              Copy it now. It is stored hashed and cannot be shown again.
            </p>
            <code className="key-value" ref={keyTextRef}>
              {created}
            </code>
            <div className="sheet-actions">
              <span className="copy-note" aria-live="polite">
                {copied ? "Copied" : ""}
              </span>
              <button className="secondary" ref={copyBtnRef} onClick={copyKey}>
                {copied ? "Copied" : "Copy key"}
              </button>
              <button onClick={closeSheet}>Done</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
