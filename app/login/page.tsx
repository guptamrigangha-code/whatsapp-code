"use client";

import { useState } from "react";
import { Mascot } from "../mascot.tsx";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { setAccessToken } from "../../lib/client.ts";

const EMAIL_RE = /^\S+@\S+\.\S+$/;

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // inline validation while typing, not only on submit
  const emailInvalid = email.length > 0 && !EMAIL_RE.test(email);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error ?? "login failed");
        return;
      }
            if (data?.needsVerification) {
        const next = new URLSearchParams(window.location.search).get("next");
        router.push(`/verify?email=${encodeURIComponent(data.email ?? email)}${next ? `&next=${encodeURIComponent(next)}` : ""}`);
        return;
      }
      setAccessToken(data.accessToken);
      const next = new URLSearchParams(window.location.search).get("next");
      router.push(next && next.startsWith("/") ? next : "/chat");
    } catch {
      setError("network error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-wrap">
      <form className="auth-card" onSubmit={submit}>
        <Mascot />
        <div className="auth-brand">Farchat</div>
        <h1>Log in</h1>
        <label htmlFor="email">Email</label>
        <input
          id="email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          required
          aria-invalid={emailInvalid || undefined}
          aria-describedby={emailInvalid ? "email-error" : undefined}
        />
        {emailInvalid && (
          <div className="field-error" id="email-error">
            Enter a valid email address.
          </div>
        )}
        <label htmlFor="password">Password</label>
        <input
          id="password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          required
        />
        {error && (
          <div className="error-box" role="alert" style={{ marginTop: "0.75rem" }}>
            {error}
          </div>
        )}
        <button className="full" type="submit" disabled={busy}>
          {busy ? "Logging in…" : "Log in"}
        </button>
        <p className="sub">
          No account? <Link href="/register">Register</Link>
        </p>
      </form>
    </div>
  );
}
