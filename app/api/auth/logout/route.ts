import { revokeRefreshToken, clearRefreshCookieHeader, parseCookies, REFRESH_COOKIE } from "../../../../lib/auth.ts";
import { json } from "../../../../lib/http.ts";

export async function POST(req: Request) {
  const token = parseCookies(req)[REFRESH_COOKIE];
  if (token) await revokeRefreshToken(token);
  return json({ ok: true }, { headers: { "set-cookie": clearRefreshCookieHeader() } });
}
