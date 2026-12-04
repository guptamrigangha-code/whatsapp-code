/**
 * Client-side API helper: attaches the JWT access token, transparently
 * refreshes it once via the httpOnly refresh cookie on 401, and redirects
 * to /login when the session is gone.
 */

const TOKEN_KEY = "wb_access";

export function getAccessToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function setAccessToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearAccessToken() {
  localStorage.removeItem(TOKEN_KEY);
}

export async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const doFetch = () => {
    const token = getAccessToken();
    const headers = new Headers(init.headers);
    if (token) headers.set("authorization", `Bearer ${token}`);
    if (init.body && !headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
    return fetch(path, { ...init, headers });
  };

  let res = await doFetch();
  if (res.status !== 401) return res;

  // try one token refresh via the rotating cookie
  const refreshed = await fetch("/api/auth/refresh", { method: "POST" });
  if (refreshed.ok) {
    const data = await refreshed.json().catch(() => null);
    if (data?.accessToken) {
      setAccessToken(data.accessToken);
      res = await doFetch();
      if (res.status !== 401) return res;
    }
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
