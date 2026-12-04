import { consumeRefreshToken, issueRefreshToken, signAccessToken, refreshCookieHeader, parseCookies, REFRESH_COOKIE } from "../../../../lib/auth.ts";
import { json, unauthorized } from "../../../../lib/http.ts";

/**
 * Rotate the refresh token: the cookie's token is consumed (row deleted),
 * a fresh one is issued. The old cookie stops working immediately.
 */
export async function POST(req: Request) {
  const token = parseCookies(req)[REFRESH_COOKIE];
  if (!token) return unauthorized("missing refresh token");

  const userId = await consumeRefreshToken(token);
  if (!userId) return unauthorized("invalid or expired refresh token");

  const [accessToken, refreshToken] = await Promise.all([
    signAccessToken(userId),
    issueRefreshToken(userId),
  ]);
  return json(
    { accessToken },
    { headers: { "set-cookie": refreshCookieHeader(refreshToken) } },
  );
}
