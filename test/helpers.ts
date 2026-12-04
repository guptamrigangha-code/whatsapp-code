/**
 * Shared helpers for route-handler tests. Handlers are imported and called
 * directly with standard Request objects — no dev server needed. npm test
 * sets APP_DB_PATH=:memory:, so every test file gets a fresh database.
 */
import { webcrypto } from "node:crypto";

export function req(
  path: string,
  init: RequestInit & { token?: string } = {},
): Request {
  const { token, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (token) headers.set("authorization", `Bearer ${token}`);
  if (rest.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  return new Request(`http://127.0.0.1:3000${path}`, { ...rest, headers });
}

export function post(path: string, body: unknown, token?: string): Request {
  return req(path, { method: "POST", body: JSON.stringify(body), token });
}

export function get(path: string, token?: string): Request {
  return req(path, { method: "GET", token });
}

export function del(path: string, token?: string): Request {
  return req(path, { method: "DELETE", token });
}

export function routeParams<T extends object>(params: T): { params: Promise<T> } {
  return { params: Promise.resolve(params) };
}

export async function body(res: Response): Promise<any> {
  return await res.json();
}

export function cookieValue(res: Response, name: string): string | null {
  const setCookie = res.headers.get("set-cookie");
  if (!setCookie) return null;
  for (const part of setCookie.split(",")) {
    const m = part.trim().match(new RegExp(`^${name}=(\\S+)`));
    if (m) return m[1];
  }
  return null;
}

let counter = 0;
export function uniqueEmail(): string {
  counter += 1;
  return `user${counter}-${webcrypto.randomUUID().slice(0, 8)}@example.com`;
}

export async function registerUser(
  register: (r: Request) => Promise<Response>,
  email = uniqueEmail(),
  password = "password123",
): Promise<{ email: string; password: string; accessToken: string }> {
  const res = await register(post("/api/auth/register", { email, password }));
  if (res.status !== 201) throw new Error(`register failed: ${res.status}`);
  const data = await body(res);
  return { email, password, accessToken: data.accessToken };
}

export async function createApiKey(
  createKeys: (r: Request) => Promise<Response>,
  accessToken: string,
): Promise<string> {
  const res = await createKeys(post("/api/keys", { name: "test" }, accessToken));
  if (res.status !== 201) throw new Error(`key creation failed: ${res.status}`);
  const data = await body(res);
  return data.apiKey;
}
