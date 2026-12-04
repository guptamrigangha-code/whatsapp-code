/**
 * Small in-memory fixed-window rate limiter.
 *
 * Good enough for a single instance (and for slowing brute force anywhere);
 * on serverless platforms each instance keeps its own counters — for strict
 * global limits swap this for Upstash or similar later.
 */

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 10_000;

export type RateLimitResult = { ok: boolean; retryAfterS: number };

export function rateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now();
  prune(now);
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, retryAfterS: 0 };
  }
  bucket.count += 1;
  if (bucket.count > limit) {
    return { ok: false, retryAfterS: Math.ceil((bucket.resetAt - now) / 1000) };
  }
  return { ok: true, retryAfterS: 0 };
}

/** Client IP: first hop of x-forwarded-for (set by Vercel), else unknown. */
export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return "unknown";
}

function prune(now: number) {
  if (buckets.size < MAX_BUCKETS) return;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

export function tooManyRequests(result: RateLimitResult): Response {
  return new Response(JSON.stringify({ error: "too many requests, try again later" }), {
    status: 429,
    headers: {
      "content-type": "application/json",
      ...(result.retryAfterS ? { "retry-after": String(result.retryAfterS) } : {}),
    },
  });
}
