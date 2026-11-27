import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  buildPortalOverview,
  escapeLikePattern,
  isPortalVerified,
  normalizeEmail,
  type PortalCandidateRow,
  type PortalInterviewRow,
  type PortalSessionRow,
} from "@/lib/student-portal";
import { getSessionOverallScore, type SessionScoreInsights } from "@/lib/session-score";
import type { Context } from "../context";
import { protectedProcedure, router } from "../trpc";

const INTERVIEW_COLUMNS =
  'id, title, description, language, "isActive", "studentReportVisible", "timeLimitMinutes", "publicSlug", "requireInvite"';
const SESSION_COLUMNS =
  'id, "interviewId", status, "startedAt", "completedAt", "totalDurationSeconds", insights';

/** Caps keep one portal load bounded even for a heavily invited email. */
const MAX_ROWS = 200;

type AuthedCtx = Context & {
  user: NonNullable<Context["user"]>;
};

async function loadAccount(ctx: AuthedCtx) {
  const { data, error } = await ctx.supabase
    .from("student_accounts")
    .select('"userId", "verifiedEmail", "verifiedAt"')
    .eq("userId", ctx.user.id)
    .maybeSingle();
  if (error) {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
  }
  return data as { userId: string; verifiedEmail: string | null; verifiedAt: string | null } | null;
}

/** Returns the student's verified email, or throws if the portal is locked. */
async function requireVerifiedEmail(ctx: AuthedCtx): Promise<string> {
  const account = await loadAccount(ctx);
  const email = normalizeEmail(ctx.user.email);
  if (!account || !email || !isPortalVerified(email, account.verifiedEmail)) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Verify your email to open the student portal.",
    });
  }
  return email;
}

async function loadStudentRows(ctx: AuthedCtx, email: string) {
  const pattern = escapeLikePattern(email);

  const { data: candidateData, error: candidateError } = await ctx.supabase
    .from("candidates")
    .select('id, "interviewId", "inviteToken", "sessionId", "createdAt"')
    .ilike("email", pattern)
    .order("createdAt", { ascending: false })
    .limit(MAX_ROWS);
  if (candidateError) {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: candidateError.message });
  }
  const candidates = (candidateData ?? []) as PortalCandidateRow[];

  // Sessions from invites, plus walk-in sessions on public mock-interview
  // links where the student typed the same email.
  const inviteSessionIds = candidates
    .map((c) => c.sessionId)
    .filter((id): id is string => !!id);

  const [inviteSessions, walkInSessions] = await Promise.all([
    inviteSessionIds.length
      ? ctx.supabase.from("sessions").select(SESSION_COLUMNS).in("id", inviteSessionIds)
      : Promise.resolve({ data: [], error: null }),
    ctx.supabase
      .from("sessions")
      .select(SESSION_COLUMNS)
      .ilike("participantEmail", pattern)
      .order("startedAt", { ascending: false })
      .limit(MAX_ROWS),
  ]);
  for (const result of [inviteSessions, walkInSessions]) {
    if (result.error) {
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: result.error.message });
    }
  }

  const sessionById = new Map<string, PortalSessionRow>();
  for (const row of [...(inviteSessions.data ?? []), ...(walkInSessions.data ?? [])]) {
    const session = row as PortalSessionRow;
    sessionById.set(session.id, session);
  }
  const sessions = [...sessionById.values()];

  const interviewIds = [
    ...new Set([
      ...candidates.map((c) => c.interviewId),
      ...sessions.map((s) => s.interviewId),
    ]),
  ];
  let interviews: PortalInterviewRow[] = [];
  if (interviewIds.length) {
    const { data, error } = await ctx.supabase
      .from("interviews")
      .select(INTERVIEW_COLUMNS)
      .in("id", interviewIds);
    if (error) {
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
    }
    interviews = (data ?? []) as PortalInterviewRow[];
  }

  return { candidates, sessions, interviews };
}

export const studentRouter = router({
  /** Account state for the portal shell: is this a student, and verified? */
  me: protectedProcedure.query(async ({ ctx }) => {
    const account = await loadAccount(ctx);
    const { data: profile } = await ctx.supabase
      .from("profiles")
      .select("name")
      .eq("id", ctx.user.id)
      .maybeSingle();
    return {
      isStudentAccount: !!account,
      email: ctx.user.email ?? null,
      name: (profile as { name: string | null } | null)?.name ?? null,
      verified: !!account && isPortalVerified(ctx.user.email, account.verifiedEmail),
    };
  }),

  overview: protectedProcedure.query(async ({ ctx }) => {
    const email = await requireVerifiedEmail(ctx);
    const rows = await loadStudentRows(ctx, email);
    return buildPortalOverview(rows);
  }),

  report: protectedProcedure
    .input(z.object({ sessionId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const email = await requireVerifiedEmail(ctx);

      const { data: sessionData, error } = await ctx.supabase
        .from("sessions")
        .select(
          `${SESSION_COLUMNS}, "participantEmail", summary, themes, "modeUsed"`,
        )
        .eq("id", input.sessionId)
        .maybeSingle();
      if (error) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
      }
      const session = sessionData as
        | (PortalSessionRow & {
            participantEmail: string | null;
            summary: string | null;
            themes: string[] | null;
            modeUsed: string;
          })
        | null;
      // Same NOT_FOUND for "missing" and "not yours" so ids cannot be probed.
      if (!session) throw new TRPCError({ code: "NOT_FOUND" });

      let owns = normalizeEmail(session.participantEmail) === email;
      if (!owns) {
        const { data: invite } = await ctx.supabase
          .from("candidates")
          .select("id")
          .eq("sessionId", session.id)
          .ilike("email", escapeLikePattern(email))
          .limit(1)
          .maybeSingle();
        owns = !!invite;
      }
      if (!owns) throw new TRPCError({ code: "NOT_FOUND" });

      const { data: interviewData } = await ctx.supabase
        .from("interviews")
        .select(INTERVIEW_COLUMNS)
        .eq("id", session.interviewId)
        .maybeSingle();
      const interview = interviewData as PortalInterviewRow | null;
      if (!interview) throw new TRPCError({ code: "NOT_FOUND" });

      if (!interview.studentReportVisible) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Your faculty has not shared reports for this interview.",
        });
      }
      if (session.status !== "COMPLETED" || session.insights == null) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "This report is not ready yet.",
        });
      }

      const { data: messageData } = await ctx.supabase
        .from("messages")
        .select("id, role, content, timestamp")
        .eq("sessionId", session.id)
        .in("role", ["USER", "ASSISTANT"])
        // Same filter as the faculty transcript: drawings and code snapshots
        // are not conversation turns.
        .not("contentType", "in", "(WHITEBOARD,CODE)")
        .order("timestamp", { ascending: true })
        .limit(500);

      const insights = (session.insights ?? {}) as Record<string, unknown>;
      return {
        sessionId: session.id,
        interview: {
          id: interview.id,
          title: interview.title,
          language: interview.language,
        },
        startedAt: session.startedAt,
        completedAt: session.completedAt,
        durationSeconds: session.totalDurationSeconds,
        mode: session.modeUsed,
        overallScore: getSessionOverallScore(insights as SessionScoreInsights),
        summary: session.summary,
        themes: session.themes ?? [],
        // Only the parts of the AI report meant as feedback for the student.
        questionEvaluations: Array.isArray(insights.questionEvaluations)
          ? (insights.questionEvaluations as {
              question?: string;
              score?: number | string;
              evaluation?: string;
              highlights?: string[];
              improvements?: string[];
            }[])
          : [],
        criteriaEvaluations: Array.isArray(insights.criteriaEvaluations)
          ? (insights.criteriaEvaluations as {
              name?: string;
              score?: number | string;
              reasoning?: string;
            }[])
          : [],
        transcript: ((messageData ?? []) as {
          id: string;
          role: "USER" | "ASSISTANT";
          content: string;
          timestamp: string;
        }[]),
      };
    }),
});
