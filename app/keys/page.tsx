"use client";

import { useCallback, useEffect, useState } from "react";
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
  const [error, setError] = useState("");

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
    const res = await api("/api/keys", {
      method: "POST",
      body: JSON.stringify({ name: name.trim() || "default" }),
    });
    if (res.ok) {
      const data = await res.json();
      setCreated(data.apiKey);
      setName("");
      load();
    } else {
      const data = await res.json().catch(() => null);
      setError(data?.error ?? "could not create key");
    }
  }

  async function revoke(id: string) {
    const res = await api(`/api/keys/${id}`, { method: "DELETE" });
    if (res.ok) load();
  }

  return (
    <div>
      <div className="topbar">
        <span className="brand">API keys</span>
        <span className="spacer" />
        <Link href="/chat">Chat</Link>
        <button className="secondary" onClick={logout}>
          Log out
        </button>
      </div>
      <div className="page-wrap">
        <p>
          API keys authenticate the runner and other programmatic clients
          (<code>Authorization: Bearer wbk_…</code>). The full key is shown only
          once, at creation.
        </p>
        <form className="new-key-row" onSubmit={createKey}>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="key name (optional)"
            maxLength={80}
            aria-label="key name"
          />
          <button type="submit">Create key</button>
        </form>
        {created && (
          <div className="key-new">
            <div>{created}</div>
            <div className="note">
              Copy this key now. It is stored hashed and cannot be shown again.
            </div>
          </div>
        )}
        {keys.map((k) => (
          <div className="key-item" key={k.id}>
            <span className="prefix">{k.prefix}…</span>
            <span>{k.name}</span>
            <span className="grow" />
            <span className="when">
              {k.revokedAt
                ? `revoked ${new Date(k.revokedAt).toLocaleDateString()}`
                : k.lastUsedAt
                  ? `last used ${new Date(k.lastUsedAt).toLocaleDateString()}`
                  : `created ${new Date(k.createdAt).toLocaleDateString()}`}
            </span>
            {!k.revokedAt && (
              <button className="danger" onClick={() => revoke(k.id)}>
                Revoke
              </button>
            )}
          </div>
        ))}
        {keys.length === 0 && <div className="empty">No API keys yet.</div>}
        {error && <div className="error-box">{error}</div>}
      </div>
    </div>
  );
}
