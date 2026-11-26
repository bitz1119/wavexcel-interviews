import type { IncomingMessage } from "node:http";
import type { WebSocket } from "ws";

import { getSessionTokenSecret, verifyRelayTicket } from "../src/lib/session-token";

/**
 * Connection guards shared by both voice relays.
 *
 * Every connection must present a short-lived ticket issued by the Next app
 * (/api/voice/ticket) in its first message, so the relays can't be used as a
 * free LLM/ASR/TTS proxy. Browser origins are also restricted when known.
 */

/** Largest single WebSocket frame accepted from browsers (audio chunks are far smaller). */
export const RELAY_MAX_PAYLOAD_BYTES = 2 * 1024 * 1024;

function allowedOrigins(): Set<string> {
  const out = new Set<string>();
  for (const raw of [process.env.NEXT_PUBLIC_APP_URL, ...(process.env.RELAY_ALLOWED_ORIGINS ?? "").split(",")]) {
    const v = raw?.trim();
    if (!v) continue;
    try {
      out.add(new URL(v).origin);
    } catch {
      // ignore malformed entries
    }
  }
  return out;
}

/** Validates config at startup; exits loudly instead of running an open relay. */
export function assertRelayAuthConfigured(log: { error: (...a: unknown[]) => void }): void {
  try {
    getSessionTokenSecret();
  } catch (err) {
    log.error(
      `Relay auth is not configured: ${(err as Error).message}. ` +
        "Set SESSION_TOKEN_SECRET (same value as the web app) before starting the relay.",
    );
    process.exit(1);
  }
}

/** Rejects cross-site browser connections when an allow-list is configured. */
export function isAllowedOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser clients still need a valid ticket.
  const allowed = allowedOrigins();
  if (allowed.size === 0) return true;
  if (allowed.has(origin)) return true;
  // Local development: any localhost port talks to localhost relays.
  try {
    const host = new URL(origin).hostname;
    return process.env.NODE_ENV !== "production" && (host === "localhost" || host === "127.0.0.1");
  } catch {
    return false;
  }
}

/** Verifies the ticket on the init/mic_test message; closes the socket when invalid. */
export function checkRelayTicket(ws: WebSocket, msg: { ticket?: unknown }): boolean {
  if (verifyRelayTicket(msg.ticket)) return true;
  try {
    ws.send(JSON.stringify({ type: "error", message: "Not authorized to use the voice relay" }));
  } catch {
    // socket may already be closing
  }
  ws.close(4401, "unauthorized");
  return false;
}

function reject(ws: WebSocket, message: string): null {
  try {
    ws.send(JSON.stringify({ type: "error", message }));
  } catch {
    // socket may already be closing
  }
  ws.close(4401, "unauthorized");
  return null;
}

/**
 * Decides which interview context the relay runs for an `init` message.
 *
 * Student tickets ("s:<sessionId>") carry the interview context loaded by the
 * server; the browser's copy is ignored except for where to resume. Staff
 * tickets ("u:<userId>", previews and practice) may supply their own context.
 */
export function resolveInitContext(
  claims: { subject: string; context?: Record<string, unknown> } | null,
  clientContext: unknown,
): { ok: true; context: Record<string, unknown> } | { ok: false; error: string } {
  if (!claims) return { ok: false, error: "Not authorized to use the voice relay" };
  const client =
    clientContext && typeof clientContext === "object" ? (clientContext as Record<string, unknown>) : {};
  if (claims.subject.startsWith("u:")) return { ok: true, context: client };
  if (!claims.context) return { ok: false, error: "This ticket is not valid for an interview session" };
  const questions = Array.isArray(claims.context.questions) ? claims.context.questions : [];
  const requested = Number(client.startQuestionIndex);
  const startQuestionIndex =
    Number.isInteger(requested) && requested >= 0 && requested < Math.max(questions.length, 1)
      ? requested
      : undefined;
  return {
    ok: true,
    context: { ...claims.context, ...(startQuestionIndex !== undefined ? { startQuestionIndex } : {}) },
  };
}

/** Verifies the init ticket and returns the context to run, or closes the socket. */
export function authorizeRelayInit(
  ws: WebSocket,
  msg: { ticket?: unknown; context?: unknown },
): Record<string, unknown> | null {
  const result = resolveInitContext(verifyRelayTicket(msg.ticket), msg.context);
  return result.ok ? result.context : reject(ws, result.error);
}
