/**
 * Rules for when a participant may still write to their own interview session.
 *
 * Pure so tests can exercise them without a database.
 */

export interface SessionWriteState {
  status?: string | null;
  completedAt?: string | null;
}

/**
 * Grace periods after COMPLETED. The client flushes its last code/whiteboard
 * snapshot and finishes uploading recordings as the session ends, and those
 * requests can land just after the session row flips to COMPLETED.
 */
export const SNAPSHOT_GRACE_MS = 2 * 60 * 1000;
export const RECORDING_GRACE_MS = 30 * 60 * 1000;

export function sessionWriteAllowed(
  session: SessionWriteState | null | undefined,
  graceMs = 0,
  now = Date.now(),
): boolean {
  if (!session) return false;
  if (session.status === "IN_PROGRESS") return true;
  if (session.status !== "COMPLETED" || graceMs <= 0 || !session.completedAt) return false;
  const completed = new Date(session.completedAt).getTime();
  return Number.isFinite(completed) && now - completed <= graceMs;
}

/** Anti-cheating events per session per minute; real proctoring emits far fewer. */
export const VIOLATION_REPORTS_PER_MINUTE = 60;
export const MAX_VIOLATION_LOG_ENTRIES = 500;

/** Stamps a client-reported violation with the time the server received it. */
export function stampViolation<V extends Record<string, unknown>>(
  violation: V,
  now = Date.now(),
): V & { receivedAt: string } {
  return { ...violation, receivedAt: new Date(now).toISOString() };
}
