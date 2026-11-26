import { NextResponse } from "next/server";
import { getRouteUser } from "@/server/route-user";
import { sessionAccessError } from "@/server/session-access";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { createLogger } from "@/lib/logger";

const log = createLogger("api/voice/token");

/**
 * POST /api/voice/token
 * Validate the interview exists and return session metadata.
 */
export async function POST(req: Request) {
  const { interviewId, sessionId } = await req.json().catch(() => ({}));
  const denied = await sessionAccessError(sessionId, await getRouteUser());
  if (denied) return denied;

  try {
    const { data: interview } = await supabaseAdmin
      .from("interviews")
      .select("*, questions(*)")
      .eq("id", interviewId)
      .order("order", { referencedTable: "questions", ascending: true })
      .single();

    if (!interview) {
      return NextResponse.json(
        { error: "Interview not found" },
        { status: 404 },
      );
    }

    const questions = (interview.questions ?? []) as unknown[];

    return NextResponse.json({
      sessionId,
      interviewTitle: interview.title,
      aiName: interview.aiName,
      questionCount: questions.length,
    });
  } catch (error) {
    log.error("Voice session init error:", error);
    return NextResponse.json(
      { error: "Failed to initialize voice session" },
      { status: 500 },
    );
  }
}
