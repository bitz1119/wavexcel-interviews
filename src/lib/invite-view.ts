import { interviewForParticipant } from "@/lib/code-runner/test-cases";

/**
 * What an invite link holder may see (candidate.getByToken).
 *
 * The token is a bearer credential held by the candidate, so this must never
 * include the AI evaluation, integrity log, code grading, hidden test cases or
 * the owner's private notes about the candidate. Only the fields the invite
 * pages read are passed through.
 */

/** Session columns the invite pages need to route, resume and run the interview. */
export const INVITE_SESSION_FIELDS = [
  "id",
  "status",
  "currentQuestionId",
  "modeUsed",
  "startedAt",
  "completedAt",
] as const;

/** Message columns used to rebuild the transcript and drawings on resume. */
export const INVITE_MESSAGE_FIELDS = [
  "id",
  "role",
  "content",
  "contentType",
  "questionId",
  "timestamp",
  "whiteboardData",
  "whiteboardImageUrl",
] as const;

function pick<T extends Record<string, unknown>>(row: T, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (k in row) out[k] = row[k];
  return out;
}

export function inviteViewForParticipant(candidate: Record<string, unknown>) {
  const session = candidate.session as Record<string, unknown> | null | undefined;
  const messages = Array.isArray(session?.messages) ? (session!.messages as Record<string, unknown>[]) : [];
  return {
    id: candidate.id as string,
    name: (candidate.name as string | null | undefined) ?? null,
    interviewId: candidate.interviewId as string,
    sessionId: (candidate.sessionId as string | null | undefined) ?? null,
    session: session
      ? ({
          ...pick(session, INVITE_SESSION_FIELDS),
          messages: messages.map((m) => pick(m, INVITE_MESSAGE_FIELDS)),
        } as Record<string, unknown> & { messages: Record<string, unknown>[] })
      : null,
    interview: interviewForParticipant(candidate.interview as Record<string, unknown>),
  };
}
