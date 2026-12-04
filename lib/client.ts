/**
 * Client-side API helper: attaches the JWT access token, transparently
 * refreshes it once via the httpOnly refresh cookie on 401, and redirects
 * to /login when the session is gone.
 *
 * The access token lives in runtime memory only — never localStorage — so
 * a hard reload starts tokenless and silently refreshes from the cookie.
 */

let accessToken: string | null = null;
let refreshInFlight: Promise<string | null> | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string) {
  accessToken = token;
}

export function clearAccessToken() {
  accessToken = null;
}

/** Silent refresh via the rotating httpOnly cookie; single-flight. */
export function silentRefresh(): Promise<string | null> {
  if (!refreshInFlight) {
    refreshInFlight = fetch("/api/auth/refresh", { method: "POST" })
      .then(async (res) => {
        if (!res.ok) return null;
        const data = await res.json().catch(() => null);
        return data?.accessToken ?? null;
      })
      .catch(() => null)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

export async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const doFetch = () => {
    const headers = new Headers(init.headers);
    if (accessToken) headers.set("authorization", `Bearer ${accessToken}`);
    if (init.body && !headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
    return fetch(path, { ...init, headers });
  };

  // hard reload: no token in memory yet, try one silent refresh
  if (!accessToken) {
    const token = await silentRefresh();
    if (token) accessToken = token;
  }

  let res = await doFetch();
  if (res.status !== 401) return res;

  // expired token: one refresh via the rotating cookie
  const token = await silentRefresh();
  if (token) {
    accessToken = token;
    res = await doFetch();
    if (res.status !== 401) return res;
  }

  clearAccessToken();
  window.location.href = "/login";
  return res;
}

export async function logout() {
  await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
  clearAccessToken();
  window.location.href = "/login";
}
