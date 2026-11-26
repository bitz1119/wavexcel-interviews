/**
 * Fixed-window, in-memory rate limiter for public (student-facing) endpoints.
 *
 * In-memory means limits are per server process. That is enough to stop a
 * single client from burning paid AI tokens; behind several instances, put a
 * shared limiter (e.g. Redis or the reverse proxy) in front as well.
 */

const buckets = new Map<string, { count: number; resetAt: number }>();

const sweep = setInterval(() => {
  const now = Date.now();
  buckets.forEach((entry, key) => {
    if (entry.resetAt <= now) buckets.delete(key);
  });
}, 60_000);
sweep.unref?.();

export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

/** Returns true when the call is allowed, false when the limit is exceeded. */
export function takeToken(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  let entry = buckets.get(key);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + windowMs };
    buckets.set(key, entry);
  }
  entry.count += 1;
  return entry.count <= limit;
}

/** Route-handler helper: 429 response when `limit` per `windowMs` is exceeded for this scope + IP. */
export function publicRateLimit(
  req: Request,
  scope: string,
  limit: number,
  windowMs = 60_000,
): Response | null {
  if (takeToken(`${scope}:${clientIp(req)}`, limit, windowMs)) return null;
  return Response.json(
    { error: "Too many requests. Please slow down and try again shortly." },
    { status: 429, headers: { "Retry-After": String(Math.ceil(windowMs / 1000)) } },
  );
}
