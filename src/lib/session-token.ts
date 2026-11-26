import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Signed capabilities for unauthenticated interview participants.
 *
 * - Session tokens prove the holder created (or was invited to) one specific
 *   interview session. They are stored in an httpOnly cookie per session.
 * - Relay tickets are short-lived proofs that the Next app vouched for a
 *   WebSocket connection to the voice relays.
 *
 * Both are HMAC-SHA256 over a purpose-prefixed payload. Pure Node: no Next
 * imports, so the standalone relay servers can verify them too.
 */

export const SESSION_COOKIE_PREFIX = "wxs_";
export const SESSION_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 14;
export const RELAY_TICKET_TTL_MS = 2 * 60 * 1000;

let cachedSecret: Buffer | null = null;

export function getSessionTokenSecret(env: NodeJS.ProcessEnv = process.env): Buffer {
  if (cachedSecret && env === process.env) return cachedSecret;
  const explicit = env.SESSION_TOKEN_SECRET?.trim();
  let secret: Buffer;
  if (explicit) {
    if (explicit.length < 32) {
      throw new Error("SESSION_TOKEN_SECRET must be at least 32 characters");
    }
    secret = Buffer.from(explicit, "utf8");
  } else {
    // Derive from the service-role key so existing deployments keep working;
    // set SESSION_TOKEN_SECRET explicitly in production (and on the relays).
    const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (!serviceKey) {
      throw new Error("Set SESSION_TOKEN_SECRET (or SUPABASE_SERVICE_ROLE_KEY) to sign interview sessions");
    }
    secret = createHash("sha256").update(`wavexcel-session-token:${serviceKey}`).digest();
  }
  if (env === process.env) cachedSecret = secret;
  return secret;
}

function hmac(secret: Buffer, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

const SESSION_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function sessionCookieName(sessionId: string): string {
  if (!SESSION_ID_RE.test(sessionId)) throw new Error("Invalid session id");
  return `${SESSION_COOKIE_PREFIX}${sessionId}`;
}

export function signSessionToken(sessionId: string, secret = getSessionTokenSecret()): string {
  return hmac(secret, `session:${sessionId}`);
}

export function verifySessionToken(
  sessionId: string,
  token: string | null | undefined,
  secret = getSessionTokenSecret(),
): boolean {
  if (!token || !SESSION_ID_RE.test(sessionId)) return false;
  return safeEqual(token, signSessionToken(sessionId, secret));
}

/** Parses a raw Cookie header into name → value. */
export function parseCookieHeader(header: string | null | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const raw = part.slice(idx + 1).trim();
    try {
      out.set(name, decodeURIComponent(raw));
    } catch {
      out.set(name, raw);
    }
  }
  return out;
}

/** Session ids for which the cookie jar holds a valid token. */
export function validSessionIdsFromCookies(
  cookies: Iterable<[string, string]>,
  secret = getSessionTokenSecret(),
): string[] {
  const ids: string[] = [];
  for (const [name, value] of cookies) {
    if (!name.startsWith(SESSION_COOKIE_PREFIX)) continue;
    const sessionId = name.slice(SESSION_COOKIE_PREFIX.length);
    if (verifySessionToken(sessionId, value, secret)) ids.push(sessionId);
  }
  return ids;
}

/** Maximum serialized ticket size (it may carry the full interview script). */
export const RELAY_TICKET_MAX_CHARS = 256 * 1024;

export interface RelayTicketClaims {
  /** "s:<sessionId>" for students, "u:<userId>" for signed-in staff. */
  subject: string;
  /**
   * Server-loaded interview context. Present on student interview tickets so
   * the relay never trusts the prompt/questions sent by the browser.
   */
  context?: Record<string, unknown>;
}

/** `<payloadB64>.<sig>` where payload is JSON `{ sub, exp, nonce, ctx? }`. */
export function signRelayTicket(
  subject: string,
  now = Date.now(),
  secret = getSessionTokenSecret(),
  context?: Record<string, unknown>,
): string {
  const payload = {
    sub: subject,
    exp: now + RELAY_TICKET_TTL_MS,
    nonce: randomBytes(9).toString("base64url"),
    ...(context ? { ctx: context } : {}),
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${body}.${hmac(secret, `relay:${body}`)}`;
}

export function verifyRelayTicket(
  ticket: unknown,
  now = Date.now(),
  secret = getSessionTokenSecret(),
): RelayTicketClaims | null {
  if (typeof ticket !== "string" || ticket.length > RELAY_TICKET_MAX_CHARS) return null;
  const dot = ticket.lastIndexOf(".");
  if (dot <= 0) return null;
  const body = ticket.slice(0, dot);
  const sig = ticket.slice(dot + 1);
  if (!safeEqual(sig, hmac(secret, `relay:${body}`))) return null;
  let payload: { sub?: unknown; exp?: unknown; ctx?: unknown };
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof payload.sub !== "string" || typeof payload.exp !== "number") return null;
  if (!Number.isFinite(payload.exp) || payload.exp < now) return null;
  const context =
    payload.ctx && typeof payload.ctx === "object" && !Array.isArray(payload.ctx)
      ? (payload.ctx as Record<string, unknown>)
      : undefined;
  return context ? { subject: payload.sub, context } : { subject: payload.sub };
}
