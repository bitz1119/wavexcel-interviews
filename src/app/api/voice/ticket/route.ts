import { NextResponse } from "next/server";

import { publicRateLimit } from "@/lib/public-rate-limit";
import { signRelayTicket } from "@/lib/session-token";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getRouteUser } from "@/server/route-user";
import { getSessionAccess, participantSessionIds } from "@/server/session-access";

/**
 * POST /api/voice/ticket   body: { sessionId?: string }
 *
 * Issues a short-lived signed ticket the browser sends in its first message to
 * the voice relays, so they can't be used as a free AI proxy.
 *
 * - With a sessionId the caller can access: the ticket carries the interview
 *   context loaded from the database, and the relay uses that instead of the
 *   browser's copy (students can't rewrite their interviewer's instructions).
 * - Without one: signed-in staff (practice/preview) get a user ticket, and
 *   students holding a session cookie get a ticket valid only for the mic test.
 */
export async function POST(req: Request) {
  const limited = publicRateLimit(req, "relay-ticket", 30);
  if (limited) return limited;

  const body = (await req.json().catch(() => null)) as { sessionId?: unknown } | null;
  const sessionId = typeof body?.sessionId === "string" && body.sessionId ? body.sessionId : null;
  const user = await getRouteUser();

  if (sessionId) {
    const access = await getSessionAccess(sessionId, { user }).catch(() => null);
    if (!access) return NextResponse.json({ error: "Not authorized" }, { status: 403 });
    const context = await loadInterviewContext(sessionId);
    if (!context) return NextResponse.json({ error: "Session not found" }, { status: 404 });
    return NextResponse.json({ ticket: signRelayTicket(`s:${sessionId}`, Date.now(), undefined, context) });
  }

  if (user) {
    return NextResponse.json({ ticket: signRelayTicket(`u:${user.id}`) });
  }
  const sessions = await participantSessionIds();
  if (sessions.length > 0) {
    return NextResponse.json({ ticket: signRelayTicket(`s:${sessions[sessions.length - 1]}`) });
  }
  return NextResponse.json({ error: "Not authorized" }, { status: 401 });
}

/** Mirrors the context the session pages build for the voice interface. */
async function loadInterviewContext(sessionId: string): Promise<Record<string, unknown> | null> {
  const { data } = await supabaseAdmin
    .from("sessions")
    .select(
      "status, interview:interviews!inner(title, objective, aiName, aiTone, language, followUpDepth, questions(text, type, description, options, starterCode, order))",
    )
    .eq("id", sessionId)
    .order("order", { referencedTable: "interviews.questions", ascending: true })
    .single();
  const row = data as {
    status?: string;
    interview?: {
      title: string;
      objective: string | null;
      aiName: string;
      aiTone: string;
      language: string;
      followUpDepth: string;
      questions: Array<Record<string, unknown> & { order: number }>;
    };
  } | null;
  if (!row?.interview || row.status !== "IN_PROGRESS") return null;
  const i = row.interview;
  return {
    title: i.title,
    objective: i.objective,
    aiName: i.aiName,
    aiTone: i.aiTone,
    language: i.language,
    followUpDepth: i.followUpDepth,
    questions: [...(i.questions ?? [])]
      .sort((a, b) => a.order - b.order)
      .map((q) => ({
        text: q.text,
        type: q.type,
        description: q.description ?? null,
        options: q.options ?? null,
        starterCode: q.starterCode ?? null,
        order: q.order,
      })),
  };
}
