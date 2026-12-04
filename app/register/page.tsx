"use client";

import { useState } from "react";
import { Mascot } from "../mascot.tsx";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { setAccessToken } from "../../lib/client.ts";

const EMAIL_RE = /^\S+@\S+\.\S+$/;

export default function RegisterPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // inline validation while typing, not only on submit
  const emailInvalid = email.length > 0 && !EMAIL_RE.test(email);
  const passwordShort = password.length > 0 && password.length < 8;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error ?? "registration failed");
        return;
      }
            if (data?.needsVerification) {
        const next = new URLSearchParams(window.location.search).get("next");
        router.push(`/verify?email=${encodeURIComponent(data.email ?? email)}${next ? `&next=${encodeURIComponent(next)}` : ""}`);
        return;
      }
      setAccessToken(data.accessToken);
      router.push("/chat");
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
        <h1>Create account</h1>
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
        <label htmlFor="password">Password (min 8 characters)</label>
        <input
          id="password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          minLength={8}
          required
          aria-invalid={passwordShort || undefined}
          aria-describedby={passwordShort ? "password-error" : undefined}
        />
        {passwordShort && (
          <div className="field-error" id="password-error">
            Use at least 8 characters.
          </div>
        )}
        {error && (
          <div className="error-box" role="alert" style={{ marginTop: "0.75rem" }}>
            {error}
          </div>
        )}
        <button className="full" type="submit" disabled={busy}>
          {busy ? "Creating…" : "Register"}
        </button>
        <p className="sub">
          Already registered? <Link href="/login">Log in</Link>
        </p>
      </form>
    </div>
  );
}
