import { codeResultLine } from "@/lib/code-runner/report";
import { buildInterviewerPrompt } from "@/lib/ai/prompts/interviewer";
import { getProvider } from "@/lib/ai/registry";
import type { LLMMessage } from "@/lib/ai/types";
import { createLogger } from "@/lib/logger";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { NextResponse } from "next/server";
import { publicRateLimit } from "@/lib/public-rate-limit";
import { getRouteUser } from "@/server/route-user";
import { sessionAccessError } from "@/server/session-access";

/** AI and network calls can be slow; lets hosts such as Vercel allow up to 5 minutes. */
export const maxDuration = 300;

const log = createLogger("api/ai/chat");

const MOVE_ON_PATTERN =
  /\b(next\s*question|move\s*on|skip\s*(this|it)?|next\s*one|let'?s\s*(move|continue)\s*(on|forward)?)\b/i;

const MAX_HISTORY_MESSAGES = 80;
const MAX_MESSAGE_CHARS = 6000;

export async function POST(req: Request) {
  const limited = publicRateLimit(req, "ai-chat", 30);
  if (limited) return limited;

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
  const { sessionId, currentQuestionIndex, manualNavigation } = body;
  const messages: unknown[] = Array.isArray(body.messages)
    ? body.messages.slice(-MAX_HISTORY_MESSAGES)
    : [];

  const user = await getRouteUser();
  const denied = await sessionAccessError(sessionId, user);
  if (denied) return denied;

  try {
    // The interview is derived from the session, never trusted from the client.
    const { data: session } = await supabaseAdmin
      .from("sessions")
      .select("interviewId, status, codeResults")
      .eq("id", sessionId)
      .single();
    if (!session) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }
    if (session.status !== "IN_PROGRESS") {
      return NextResponse.json({ error: "Session is no longer active" }, { status: 409 });
    }
    const interviewId = session.interviewId;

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

    const provider = getProvider(interview.llmProvider);

    const conversationHistory: LLMMessage[] = (messages as { role?: unknown; content?: unknown }[])
      .filter(
        (m): m is { role: unknown; content: string } =>
          !!m && typeof m.content === "string" && m.content.trim().length > 0,
      )
      .map((m) => ({
        role: m.role === "assistant" ? ("assistant" as const) : ("user" as const),
        content: m.content.trim().slice(0, MAX_MESSAGE_CHARS),
      }));

    const promptMessages = buildInterviewerPrompt({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      interview: interview as any,
      conversationHistory,
      currentQuestionIndex: currentQuestionIndex ?? 0,
      currentCodeResult: codeResultLine(
        session.codeResults,
        (interview.questions as { id: string }[] | null)?.[currentQuestionIndex ?? 0]?.id,
      ),
    });

    const response = await provider.generateResponse({
      messages: promptMessages,
      temperature: 0.7,
      maxTokens: 1024,
      model: interview.llmModel ?? undefined,
    });

    const isComplete = response.content.includes("[INTERVIEW_COMPLETE]");
    let questionAdvanced = response.content.includes("[NEXT_QUESTION]");

    // Ignore [NEXT_QUESTION] in the greeting message — the AI sometimes
    // mistakenly includes it when first asking Q1 from the introduction.
    if (questionAdvanced && conversationHistory.length === 0) {
      questionAdvanced = false;
    }

    if (questionAdvanced && manualNavigation) {
      questionAdvanced = false;
    }

    const cleanContent = response.content
      .replace("[INTERVIEW_COMPLETE]", "")
      .replace("[NEXT_QUESTION]", "")
      .trim();

    // Fallback: detect when the AI moved to the next question without the marker.
    // This catches the common case where the user says "next question" and the AI
    // transitions verbally but forgets [NEXT_QUESTION].
    if (
      !manualNavigation &&
      !questionAdvanced &&
      !isComplete &&
      conversationHistory.length > 0
    ) {
      const lastUserMsg = [...conversationHistory]
        .reverse()
        .find((m) => m.role === "user");
      if (lastUserMsg) {
        const userText =
          typeof lastUserMsg.content === "string"
            ? lastUserMsg.content
            : lastUserMsg.content.map((p) => ("text" in p ? p.text : "")).join(" ");
        const userAskedToMoveOn = MOVE_ON_PATTERN.test(userText);
        if (userAskedToMoveOn) {
          const questions = (interview.questions ?? []) as { id: string; text: string }[];
          const nextQ = questions[(currentQuestionIndex ?? 0) + 1];
          if (nextQ) {
            // Check if the AI's response references the next question's content
            const nextQWords = nextQ.text.toLowerCase().split(/\s+/).filter((w) => w.length > 4);
            const responseLower = cleanContent.toLowerCase();
            const matchCount = nextQWords.filter((w) => responseLower.includes(w)).length;
            const matchRatio = nextQWords.length > 0 ? matchCount / nextQWords.length : 0;

            if (matchRatio >= 0.4) {
              questionAdvanced = true;
              log.info("Fallback: detected question advancement without marker", {
                sessionId,
                nextQuestionText: nextQ.text,
                matchRatio,
              });
            }
          }
        }
      }
    }

    await supabaseAdmin.from("messages").insert({
      sessionId,
      role: "ASSISTANT" as const,
      content: cleanContent,
      wordCount: cleanContent.split(/\s+/).length,
    });

    if (questionAdvanced) {
      const nextIndex = (currentQuestionIndex ?? 0) + 1;
      const questions = (interview.questions ?? []) as { id: string }[];
      const nextQuestion = questions[nextIndex];
      if (nextQuestion) {
        await supabaseAdmin
          .from("sessions")
          .update({ currentQuestionId: nextQuestion.id })
          .eq("id", sessionId);
      }
    }

    return NextResponse.json({
      content: cleanContent,
      questionAdvanced,
      isComplete,
    });
  } catch (error) {
    log.error("Chat AI error:", error);
    return NextResponse.json(
      { error: "Failed to generate response" },
      { status: 500 },
    );
  }
}
