"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api, logout, streamGroupEvents } from "../../lib/client.ts";

type Group = {
  id: string;
  name: string;
  mode: "agent" | "llm";
  harnessSessionId?: string | null;
  ownerId: string;
  createdAt: number;
};

type Message = {
  id: string;
  groupId: string;
  role: "user" | "assistant";
  content: string;
  createdAt: number;
  authorId?: string | null;
  pending?: boolean;
  status?: "pending" | "claimed" | "answered";
};

// SSE is the live channel; when the tab is idle (hidden or untouched) the
// stream is closed and this slow poll keeps the thread vaguely fresh.
const IDLE_POLL_MS = 15000;
const IDLE_AFTER_MS = 90 * 1000;
const SSE_RETRY_MS = 3000;
const BOTTOM_THRESHOLD_PX = 48;

let tmpSeq = 0;

function timeOf(ts: number) {
  return new Date(ts).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function ChatPage() {
  const [groups, setGroups] = useState<Group[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [newName, setNewName] = useState("");
  const [newMode, setNewMode] = useState<"agent" | "llm">("agent");
  const [error, setError] = useState("");
  const [me, setMe] = useState<string | null>(null);
  const [runnerConnected, setRunnerConnected] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const threadRef = useRef<HTMLElement | null>(null);
  // only stick to the bottom while the user is already there
  const atBottomRef = useRef(true);
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);

  const loadGroups = useCallback(async () => {
    const res = await api("/api/groups");
    if (!res.ok) return;
    const data = await res.json();
    setGroups(data.groups ?? []);
    setRunnerConnected(Boolean(data.runnerConnected));
    setSelected((prev) => prev ?? data.groups?.[0]?.id ?? null);
    setLoaded(true);
  }, []);

  // last user interaction (or incoming message), drives the idle detection
  const lastActivityRef = useRef(Date.now());

  const loadMessages = useCallback(async (groupId: string) => {
    const res = await api(`/api/groups/${groupId}/messages`);
    if (!res.ok) return;
    const data = await res.json();
    setMessages((prev) => {
      const server: Message[] = data.messages ?? [];
      // an incoming message is activity too: it keeps the SSE alive and
      // wakes an idle tab back up from the slow poll
      const lastServerId = server.at(-1)?.id;
      const lastPrevId = [...prev].reverse().find((m) => !m.pending)?.id;
      if (prev.length > 0 && lastServerId && lastServerId !== lastPrevId) {
        lastActivityRef.current = Date.now();
      }
      // keep optimistic messages the server has not confirmed yet
      const pending = prev.filter((m) => m.pending && m.groupId === groupId);
      return pending.length ? [...server, ...pending] : server;
    });
  }, []);

  useEffect(() => {
    loadGroups();
  }, [loadGroups]);

  // runner presence refresh (cheap, throttled server-side)
  useEffect(() => {
    const timer = setInterval(loadGroups, 10000);
    return () => clearInterval(timer);
  }, [loadGroups]);

  // who am I (for ownership checks on delete buttons)
  useEffect(() => {
    api("/api/me").then((res) => (res.ok ? res.json() : null)).then((d) => {
      if (d?.user?.id) setMe(d.user.id);
    });
  }, []);

  // drop the selection when the open group was deleted (here or elsewhere)
  useEffect(() => {
    if (!loaded) return;
    if (selected && !groups.some((g) => g.id === selected)) {
      setSelected(groups[0]?.id ?? null);
    }
  }, [groups, selected, loaded]);

  useEffect(() => {
    const bump = () => {
      lastActivityRef.current = Date.now();
    };
    window.addEventListener("pointerdown", bump, { passive: true });
    window.addEventListener("keydown", bump);
    return () => {
      window.removeEventListener("pointerdown", bump);
      window.removeEventListener("keydown", bump);
    };
  }, []);

  useEffect(() => {
    if (!selected) return;
    loadMessages(selected);

    let disposed = false;
    let stopSse: (() => void) | null = null;
    let connecting = false;
    let slowTimer: ReturnType<typeof setInterval> | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const startSse = async () => {
      if (disposed || stopSse || connecting) return;
      connecting = true;
      const stop = await streamGroupEvents(
        selected,
        (evt) => {
          if (evt.event === "message" || evt.event === "message.deleted") {
            // a live message is activity: keep the stream open
            lastActivityRef.current = Date.now();
            loadMessages(selected);
          }
          if (evt.event === "group.deleted") {
            // this group is gone: refresh the list and drop the selection
            loadGroups();
          }
        },
        () => {
          // stream ended (server max-age, network, idle stop)
          stopSse = null;
          if (disposed || slowTimer) return; // idle poll owns the thread now
          retryTimer = setTimeout(() => {
            retryTimer = null;
            startSse();
          }, SSE_RETRY_MS);
        },
      );
      connecting = false;
      if (disposed) {
        stop();
        return;
      }
      stopSse = stop;
    };

    const closeSse = () => {
      stopSse?.();
      stopSse = null;
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const startSlow = () => {
      if (!slowTimer) slowTimer = setInterval(() => loadMessages(selected), IDLE_POLL_MS);
    };
    const stopSlow = () => {
      if (slowTimer) {
        clearInterval(slowTimer);
        slowTimer = null;
      }
    };

    startSse();

    // idle watchdog: close SSE when idle, reopen on activity
    const idleCheck = setInterval(() => {
      const hidden = document.hidden;
      const inactive = Date.now() - lastActivityRef.current > IDLE_AFTER_MS;
      if ((hidden || inactive) && stopSse) {
        closeSse();
        startSlow();
      } else if (!hidden && !inactive && !stopSse) {
        stopSlow();
        startSse();
      }
    }, 5000);

    return () => {
      disposed = true;
      clearInterval(idleCheck);
      closeSse();
      stopSlow();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [selected, loadMessages]);

  useEffect(() => {
    const el = threadRef.current;
    if (!el) return;
    if (atBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeDrawer();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawerOpen]);

  function handleThreadScroll() {
    const el = threadRef.current;
    if (!el) return;
    atBottomRef.current =
      el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_THRESHOLD_PX;
  }

  function closeDrawer() {
    setDrawerOpen(false);
    menuBtnRef.current?.focus();
  }

  function selectGroup(id: string) {
    if (id === selected) {
      // re-click on the open group: refresh instead of clearing — the load
      // effect does not re-run when `selected` does not change
      loadMessages(id);
      setDrawerOpen(false);
      return;
    }
    setSelected(id);
    setMessages([]);
    atBottomRef.current = true;
    setError("");
    setDrawerOpen(false);
    menuBtnRef.current?.focus();
  }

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
      selectGroup(data.group.id);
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
    const groupId = selected;
    setDraft("");
    // optimistic: appears instantly, reconciled with the server response
    const tmpId = `tmp-${Date.now()}-${++tmpSeq}`;
    const optimistic: Message = {
      id: tmpId,
      groupId,
      role: "user",
      content,
      createdAt: Date.now(),
      pending: true,
    };
    setMessages((prev) => [...prev, optimistic]);
    atBottomRef.current = true;
    try {
      const res = await api(`/api/groups/${groupId}/messages`, {
        method: "POST",
        body: JSON.stringify({ content }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error ?? "could not send message");
      }
      const data = await res.json();
      const saved: Message = data.message;
      setMessages((prev) => prev.map((m) => (m.id === tmpId ? saved : m)));
      setError("");
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== tmpId));
      setDraft(content);
      setError(err instanceof Error ? err.message : "could not send message");
    }
  }

  const current = groups.find((g) => g.id === selected);

  async function deleteMessage(mid: string) {
    if (!selected || !window.confirm("Delete this message?")) return;
    const res = await api(`/api/groups/${selected}/messages/${mid}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      setError(data?.error ?? "could not delete message");
      return;
    }
    setMessages((prev) => prev.filter((m) => m.id !== mid));
  }

  async function deleteGroup() {
    if (!selected || !current) return;
    if (!window.confirm(`Delete "${current.name}" and all its messages? This cannot be undone.`)) return;
    const res = await api(`/api/groups/${selected}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      setError(data?.error ?? "could not delete group");
      return;
    }
    setSelected(null);
    setMessages([]);
    loadGroups();
  }

  return (
    <div className="shell">
      <header className="topbar">
        <span className="brand">farchat</span>
        <span className="crumb" aria-hidden="true">~/farchat</span>
        <nav className="topnav" aria-label="Primary">
          <Link href="/chat" aria-current="page">
            Chats
          </Link>
          <Link href="/keys">API Keys</Link>
        </nav>
        <span className="spacer" />
        <button className="secondary" onClick={logout}>
          Log out
        </button>
      </header>
      <div className="chat-layout">
        <aside className="sidebar" data-open={drawerOpen} aria-label="Chats">
          <div className="sidebar-head">
            <h2>Chats</h2>
            <button
              className="icon-btn drawer-close"
              onClick={closeDrawer}
              aria-label="Close chats"
            >
              <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M3 3l10 10M13 3L3 13"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>
          <div className="groups">
            {loaded && groups.length === 0 && (
              <div className="empty">No chats yet. Create one below.</div>
            )}
            {groups.map((g) => (
              <button
                key={g.id}
                className={`group-item${g.id === selected ? " active" : ""}`}
                onClick={() => selectGroup(g.id)}
              >
                <span className="name">{g.name}</span>
                <span className="mode">{g.mode}</span>
                {g.harnessSessionId && (
                  <span className="session-id" title={g.harnessSessionId}>
                    {g.harnessSessionId.slice(0, 14)}…
                  </span>
                )}
              </button>
            ))}
          </div>
          <form className="new-group" onSubmit={createGroup}>
            <label htmlFor="group-name">New chat</label>
            <input
              id="group-name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Chat name"
              maxLength={80}
            />
            <div className="row">
              <select
                value={newMode}
                onChange={(e) => setNewMode(e.target.value as "agent" | "llm")}
                aria-label="Chat mode"
              >
                <option value="agent">agent</option>
                <option value="llm">llm</option>
              </select>
              <button type="submit">Create</button>
            </div>
          </form>
        </aside>
        <div
          className="scrim"
          data-open={drawerOpen}
          onClick={closeDrawer}
          aria-hidden="true"
        />
        <main
          className="thread"
          ref={threadRef}
          onScroll={handleThreadScroll}
        >
          <div className="thread-head">
            <button
              className="icon-btn menu-btn"
              ref={menuBtnRef}
              onClick={() => setDrawerOpen(true)}
              aria-label="Open chats"
              aria-expanded={drawerOpen}
            >
              <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M2 4h12M2 8h12M2 12h12"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
            </button>
            <div className="thread-title">
              <span className="name">
                {current ? current.name : "Select a chat"}
              </span>
              {current && <span className="mode-chip">{current.mode}</span>}
              {current?.harnessSessionId && (
                <span className="session-id" title={current.harnessSessionId}>
                  {current.harnessSessionId.slice(0, 18)}…
                </span>
              )}
              {current && me === current.ownerId && (
                <button className="danger" onClick={deleteGroup} aria-label={`Delete group ${current.name}`}>
                  Delete
                </button>
              )}
              {current && (
                <span className={`runner-badge${runnerConnected ? " on" : ""}`} title={runnerConnected ? "A runner (fc) is connected and polling for this group's messages" : "No runner connected: messages stay queued until you start 'fc run'"}>
                  <span className="runner-dot" aria-hidden="true" />
                  {runnerConnected ? "agent online" : "no agent"}
                </span>
              )}
            </div>
          </div>
          <div className="msgs" role="log" aria-label="Messages">
            {selected && messages.length === 0 && (
              <div className="empty">No messages yet.</div>
            )}
            {messages.map((m) => {
              const canDelete = current && me && (m.authorId === me || current.ownerId === me) && !m.pending;
              return (
                <div key={m.id} className={`msg ${m.role}${m.pending ? " pending" : ""}`}>
                  <div className="msg-head">
                    <span className="msg-role" aria-hidden="true">{m.role === "user" ? "❯ you" : "● agent"}</span>
                    <span className="sr-only">{m.role === "user" ? "You" : "Agent"}:</span>
                    {!m.pending && m.role === "user" && m.status && m.status !== "answered" && (
                      <span className="queue-chip">{m.status === "claimed" ? "[processing]" : "[queued]"}</span>
                    )}
                    <span className="msg-time">{timeOf(m.createdAt)}</span>
                    {canDelete && (
                      <button className="msg-del" aria-label="Delete message" onClick={() => deleteMessage(m.id)}>
                        ✕
                      </button>
                    )}
                  </div>
                  <div className="msg-body">{m.content}</div>
                </div>
              );
            })}
          </div>
          <form className="send-box" onSubmit={send}>
            {error && (
              <div className="error-box" role="alert">
                {error}
              </div>
            )}
            <div className="send-row">
              <span className="prompt" aria-hidden="true">❯</span>
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={
                  current ? `Message ${current.name}…` : "Select a chat"
                }
                disabled={!selected}
                maxLength={8000}
                aria-label="Message"
              />
              <button type="submit" disabled={!selected || !draft.trim()}>
                Send
              </button>
            </div>
          </form>
        </main>
      </div>
    </div>
  );
}
