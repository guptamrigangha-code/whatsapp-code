"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api, logout } from "../../lib/client.ts";

type Group = {
  id: string;
  name: string;
  mode: "agent" | "llm";
  ownerId: string;
  createdAt: number;
};

type Message = {
  id: string;
  groupId: string;
  role: "user" | "assistant";
  content: string;
  createdAt: number;
};

const POLL_MS = 2500;

export default function ChatPage() {
  const [groups, setGroups] = useState<Group[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [newName, setNewName] = useState("");
  const [newMode, setNewMode] = useState<"agent" | "llm">("agent");
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const loadGroups = useCallback(async () => {
    const res = await api("/api/groups");
    if (!res.ok) return;
    const data = await res.json();
    setGroups(data.groups ?? []);
    setSelected((prev) => prev ?? data.groups?.[0]?.id ?? null);
    setLoaded(true);
  }, []);

  const loadMessages = useCallback(async (groupId: string) => {
    const res = await api(`/api/groups/${groupId}/messages`);
    if (!res.ok) return;
    const data = await res.json();
    setMessages(data.messages ?? []);
  }, []);

  useEffect(() => {
    loadGroups();
  }, [loadGroups]);

  useEffect(() => {
    if (!selected) return;
    loadMessages(selected);
    const timer = setInterval(() => loadMessages(selected), POLL_MS);
    return () => clearInterval(timer);
  }, [selected, loadMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  async function createGroup(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    const res = await api("/api/groups", {
      method: "POST",
      body: JSON.stringify({ name: newName.trim(), mode: newMode }),
    });
    if (res.ok) {
      const data = await res.json();
      setNewName("");
      setSelected(data.group.id);
      loadGroups();
    } else {
      const data = await res.json().catch(() => null);
      setError(data?.error ?? "could not create group");
    }
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || !draft.trim()) return;
    const content = draft;
    setDraft("");
    const res = await api(`/api/groups/${selected}/messages`, {
      method: "POST",
      body: JSON.stringify({ content }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      setError(data?.error ?? "could not send message");
      setDraft(content);
    } else {
      loadMessages(selected);
    }
  }

  const current = groups.find((g) => g.id === selected);

  return (
    <div>
      <div className="topbar">
        <span className="brand">Group Chat</span>
        <span className="spacer" />
        <Link href="/keys">API keys</Link>
        <button className="secondary" onClick={logout}>
          Log out
        </button>
      </div>
      <div className="chat-layout">
        <div className="sidebar">
          <div className="groups">
            {loaded && groups.length === 0 && (
              <div className="empty">No groups yet. Create one below.</div>
            )}
            {groups.map((g) => (
              <button
                key={g.id}
                className={`group-item${g.id === selected ? " active" : ""}`}
                onClick={() => setSelected(g.id)}
              >
                {g.name}
                <span className="mode">{g.mode}</span>
              </button>
            ))}
          </div>
          <form className="new-group" onSubmit={createGroup}>
            <label htmlFor="group-name">New group</label>
            <input
              id="group-name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="name"
              maxLength={80}
            />
            <div className="row">
              <select
                value={newMode}
                onChange={(e) => setNewMode(e.target.value as "agent" | "llm")}
                aria-label="group mode"
              >
                <option value="agent">agent</option>
                <option value="llm">llm</option>
              </select>
              <button type="submit">Create</button>
            </div>
          </form>
        </div>
        <div className="thread">
          <div className="head">{current ? `${current.name} (${current.mode})` : "Chat"}</div>
          <div className="msgs">
            {selected && messages.length === 0 && <div className="empty">No messages yet.</div>}
            {messages.map((m) => (
              <div key={m.id} className={`bubble ${m.role}`}>
                {m.content}
                <div className="meta">{new Date(m.createdAt).toLocaleTimeString()}</div>
              </div>
            ))}
            <div ref={bottomRef} />
          </div>
          <form className="send-box" onSubmit={send}>
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={current ? `Message ${current.name}…` : "Select a group"}
              disabled={!selected}
              maxLength={8000}
              aria-label="message"
            />
            <button type="submit" disabled={!selected || !draft.trim()}>
              Send
            </button>
          </form>
          {error && <div className="error-box">{error}</div>}
        </div>
      </div>
    </div>
  );
}
