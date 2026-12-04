"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Mascot } from "../mascot.tsx";
import { setAccessToken } from "../../lib/client.ts";

/**
 * OTP verification screen: reached after register/login when the account
 * is not yet verified. Takes the email from ?email= or lets the user type
 * it, submits the 6-digit code, and lands in the app on success.
 */
export default function VerifyPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  // search params only exist in the browser
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const e = params.get("email");
    if (e) setEmail(e);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/auth/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, code }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error ?? "verification failed");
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

  async function resend() {
    if (busy || !email) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/auth/verify/resend", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error ?? "could not resend");
        return;
      }
      setNotice(data.alreadyVerified ? "Account is already verified — try logging in." : "New code sent. Check your inbox.");
    } catch {
      setError("network error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-wrap">
      <div className="auth-card">
        <Mascot />
        <div className="auth-brand">Farchat</div>
        <h1>Verify your email</h1>
        <p className="muted">We sent a 6-digit code to your inbox. It expires in 10 minutes.</p>
        <form onSubmit={submit}>
          <label htmlFor="email">email</label>
          <input
            id="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <label htmlFor="code">code</label>
          <input
            id="code"
            inputMode="numeric"
            pattern="\d{6}"
            maxLength={6}
            placeholder="000000"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            required
          />
          {error && (
            <p className="error-text" role="alert">
              error: {error}
            </p>
          )}
          {notice && <p className="ok-text">{notice}</p>}
          <button type="submit" disabled={busy}>
            {busy ? "verifying…" : "verify"}
          </button>
        </form>
        <p className="muted">
          <button type="button" className="linklike" onClick={resend} disabled={busy}>
            resend code
          </button>
          {" · "}
          <Link href="/login">back to login</Link>
        </p>
      </div>
    </main>
  );
}
