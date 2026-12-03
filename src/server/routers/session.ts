import { mergeRecordingEntries, mergeScreenshotEntries, shouldReplaceRecordingReference, type SessionRecordingEntry, type SessionScreenshotEntry } from "@/lib/session-media";
import { createLogger } from "@/lib/logger";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { assertMinRole, filterAccessibleProjectIds, getEffectiveProjectRole, hasProjectAccess, protectedProcedure, publicProcedure, router, type MemberRole } from "../trpc";
import { isSessionOwner, issueSessionCookie, requireSessionAccess, type SessionAccess } from "../session-access";
import { isAllowedParticipantSystemMessage } from "@/lib/chat-transitions";
import {
  MAX_VIOLATION_LOG_ENTRIES,
  RECORDING_GRACE_MS,
  SNAPSHOT_GRACE_MS,
  sessionWriteAllowed,
  stampViolation,
  VIOLATION_REPORTS_PER_MINUTE,
} from "@/lib/session-write-guard";
import { takeToken } from "@/lib/public-rate-limit";
import { interviewForParticipant } from "@/lib/code-runner/test-cases";

const TEN_MINUTES = 10 * 60 * 1000;
// Whole campuses often share one public IP, so the per-IP ceiling is generous;
// the per-student limit is what stops one person from spamming sessions.
const SESSION_CREATES_PER_IP = Number(process.env.SESSION_CREATE_LIMIT_PER_IP) || 400;
const SESSION_CREATES_PER_STUDENT = 10;

function assertSessionCreateAllowed(ip: string | undefined, studentKey: string) {
  const ipKey = ip ?? "unknown";
  if (
    !takeToken(`session-create-ip:${ipKey}`, SESSION_CREATES_PER_IP, TEN_MINUTES) ||
    !takeToken(`session-create:${ipKey}:${studentKey}`, SESSION_CREATES_PER_STUDENT, TEN_MINUTES)
  ) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: "Too many interview starts. Please wait a few minutes and try again.",
    });
  }
}

const log = createLogger("router/session");

type SessionDb = typeof import("@/lib/supabase/admin").supabaseAdmin;

/**
 * Participants may only write while their session is live (plus a short grace
 * after completion for the final flushes). Owners are not restricted here.
 */
async function assertParticipantCanWrite(
  supabase: SessionDb,
  sessionId: string,
  access: SessionAccess,
  graceMs = 0,
): Promise<void> {
  const { data, error } = await supabase
    .from("sessions")
    .select("status, completedAt")
    .eq("id", sessionId)
    .single();
  if (error && error.code !== "PGRST116") {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
  }
  if (!data) throw new TRPCError({ code: "NOT_FOUND" });
  if (access === "participant" && !sessionWriteAllowed(data, graceMs)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Session is no longer active" });
  }
}

export const sessionRouter = router({
  create: publicProcedure
    .input(
      z.object({
        interviewSlug: z.string(),
        participantName: z.string().optional(),
        participantEmail: z.string().email().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      assertSessionCreateAllowed(
        ctx.clientIp,
        `${input.interviewSlug}:${input.participantEmail?.trim().toLowerCase() ?? "anonymous"}`,
      );
      const { data: interview } = await ctx.supabase
        .from("interviews")
        .select("*, questions(*)")
        .eq("publicSlug", input.interviewSlug)
        .eq("isActive", true)
        .order("order", { referencedTable: "questions", ascending: true })
        .single();

      if (!interview) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Interview not found or inactive",
        });
      }

      // Enforce invite-only access via candidates table
      if (interview.requireInvite) {
        const email = input.participantEmail?.trim().toLowerCase();
        if (!email) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Email is required for invite-only interviews.",
          });
        }
        const { data: candidate } = await ctx.supabase
          .from("candidates")
          .select("id")
          .eq("interviewId", interview.id)
          .eq("email", email)
          .single();

        if (!candidate) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Your email is not on the invite list for this interview.",
          });
        }
      }

      const questions = (interview.questions ?? []) as { id: string }[];

      const derivedMode = interview.voiceEnabled ? "VOICE" : "CHAT";

      const { data: sessionJson, error } = await ctx.supabase.rpc(
        "create_interview_session",
        {
          p_interview_id: interview.id,
          p_participant_name: input.participantName ?? null,
          p_participant_email: input.participantEmail ?? null,
          p_mode_used: derivedMode,
          p_current_question_id: questions[0]?.id ?? null,
        },
      );

      if (error) {
        log.error("RPC error (create):", error);
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: error.message,
        });
      }

      const session = sessionJson as { id: string };
      await issueSessionCookie(session.id);

      return { sessionId: session.id, interview: interviewForParticipant(interview) };
    }),

  createPreview: protectedProcedure
    .input(
      z.object({
        interviewId: z.string(),
        questionId: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { data: interviewAccess } = await ctx.supabase
        .from("interviews")
        .select("id, projectId, project:projects!inner(organizationId)")
        .eq("id", input.interviewId)
        .single();

      if (!interviewAccess) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Interview not found" });
      }

      const project = interviewAccess.project as unknown as { organizationId: string };
      const { data: membership } = await ctx.supabase
        .from("organization_members")
        .select("role")
        .eq("workspaceId", project.organizationId)
        .eq("userId", ctx.user.id)
        .single();

      if (!membership) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "You are not a member of this organization",
        });
      }

      const projAccess = await hasProjectAccess(
        ctx.supabase,
        interviewAccess.projectId,
        ctx.user.id,
      );
      if (!projAccess) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "You do not have access to this project",
        });
      }

      const { data: interview } = await ctx.supabase
        .from("interviews")
        .select("*, questions(*)")
        .eq("id", input.interviewId)
        .order("order", { referencedTable: "questions", ascending: true })
        .single();

      if (!interview) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Interview not found" });
      }
      if (!interview.publicSlug || !interview.isActive) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Publish the interview before opening a preview session.",
        });
      }

      const { data: profile } = await ctx.supabase
        .from("profiles")
        .select("name, email")
        .eq("id", ctx.user.id)
        .single();

      const questions = (interview.questions ?? []) as { id: string }[];
      const targetQuestionId =
        input.questionId && questions.some((question) => question.id === input.questionId)
          ? input.questionId
          : questions[0]?.id ?? null;
      const derivedMode = interview.voiceEnabled ? "VOICE" : "CHAT";

      const { data: sessionJson, error } = await ctx.supabase.rpc(
        "create_interview_session",
        {
          p_interview_id: interview.id,
          p_participant_name: profile?.name ?? "Preview User",
          p_participant_email: profile?.email ?? ctx.user.email ?? null,
          p_mode_used: derivedMode,
          p_current_question_id: targetQuestionId,
        },
      );

      if (error) {
        log.error("RPC error (createPreview):", error);
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
      }

      const session = sessionJson as { id: string };
      await issueSessionCookie(session.id);
      return { sessionId: session.id, slug: interview.publicSlug };
    }),

  createFromInvite: publicProcedure
    .input(z.object({ inviteToken: z.string() }))
    .mutation(async ({ ctx, input }) => {
      assertSessionCreateAllowed(ctx.clientIp, `invite:${input.inviteToken.slice(0, 64)}`);
      // Look up candidate + interview via the RPC
      const { data: candidate } = await ctx.supabase
        .from("candidates")
        .select("*, interview:interviews(*, questions(*))")
        .eq("inviteToken", input.inviteToken)
        // The first question is what a new session starts on, so the rows must not arrive unordered.
        .order("order", { referencedTable: "interviews.questions", ascending: true })
        .single();

      if (!candidate) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Invalid invite link" });
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const interview = candidate.interview as any;
      if (!interview) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Interview is no longer available" });
      }

      // If session already exists, return it
      if (candidate.sessionId) {
        const { data: existingSession } = await ctx.supabase
          .from("sessions")
          .select("*")
          .eq("id", candidate.sessionId)
          .single();

        if (existingSession) {
          await issueSessionCookie(existingSession.id);
          return { sessionId: existingSession.id, interview: interviewForParticipant(interview), isExisting: true };
        }
      }

      // Sort questions
      const questions = (interview.questions ?? []) as { id: string; order: number }[];
      questions.sort((a, b) => a.order - b.order);

      // Create session via RPC (also links it to the candidate)
      const derivedMode = interview.voiceEnabled ? "VOICE" : "CHAT";

      const { data: sessionJson, error } = await ctx.supabase.rpc(
        "create_invite_session",
        {
          p_invite_token: input.inviteToken,
          p_mode_used: derivedMode,
          p_current_question_id: questions[0]?.id ?? null,
        },
      );

      if (error) {
        log.error("RPC error (createFromInvite):", error);
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
      }

      const session = sessionJson as { id: string };
      await issueSessionCookie(session.id);
      return { sessionId: session.id, interview: interviewForParticipant(interview), isExisting: false };
    }),

  getById: publicProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const access = await requireSessionAccess(input.id, ctx);
      const { data: session } = await ctx.supabase
        .from("sessions")
        .select(
          "*, interview:interviews!inner(*, questions(*)), messages(*)",
        )
        .eq("id", input.id)
        .order("order", {
          referencedTable: "interviews.questions",
          ascending: true,
        })
        .order("timestamp", { referencedTable: "messages", ascending: true })
        .single();

      if (!session) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      // Owner "Test as candidate" sessions also hold a participant cookie, so the
      // cookie alone can't tell them apart from a real candidate. The session
      // page only enables preview mode (no proctoring) when this is true.
      const viewerIsOwner =
        access === "owner" ||
        (!!ctx.user && (await isSessionOwner(input.id, ctx.user.id, ctx.supabase)));

      if (access === "participant") {
        // Students must not see the AI evaluation or integrity log of their own session.
        return {
          ...session,
          viewerIsOwner,
          interview: interviewForParticipant(session.interview),
          summary: null,
          insights: null,
          sentiment: null,
          themes: [],
          antiCheatingLog: [],
          codeResults: {},
        };
      }
      return { ...session, viewerIsOwner };
    }),

  sendMessage: publicProcedure
    .input(
      z.object({
        sessionId: z.string(),
        content: z.string().min(1),
        contentType: z
          .enum(["TEXT", "AUDIO", "FILE", "IMAGE", "WHITEBOARD"])
          .default("TEXT"),
        questionId: z.string().optional(),
        internal: z.boolean().optional().default(false),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const access = await requireSessionAccess(input.sessionId, ctx);
      // SYSTEM turns steer the interviewer and the report, so a participant may
      // only record the fixed question-navigation markers the chat UI sends.
      if (
        access === "participant" &&
        input.internal &&
        !isAllowedParticipantSystemMessage(input.content)
      ) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Internal messages are not allowed" });
      }
      const { data: session } = await ctx.supabase
        .from("sessions")
        .select("id, status, startedAt, lastActivityAt, activitySegments, interviewId")
        .eq("id", input.sessionId)
        .single();

      if (!session) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      if (
        session.status === "COMPLETED" ||
        session.status === "ABANDONED"
      ) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Session is no longer active",
        });
      }

      const { data: userMessage } = await ctx.supabase
        .from("messages")
        .insert({
          sessionId: input.sessionId,
          role: input.internal ? ("SYSTEM" as const) : ("USER" as const),
          content: input.content,
          contentType: input.contentType,
          questionId: input.questionId ?? null,
          wordCount: input.content.split(/\s+/).length,
        })
        .select()
        .single();

      await ctx.supabase
        .from("sessions")
        .update({ lastActivityAt: new Date().toISOString() })
        .eq("id", input.sessionId);

      return { userMessage };
    }),

  saveWhiteboard: publicProcedure
    .input(
      z.object({
        sessionId: z.string(),
        drawingId: z.string(),
        label: z.string().optional(),
        snapshotData: z.string(),
        imageDataUrl: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const access = await requireSessionAccess(input.sessionId, ctx);
      await assertParticipantCanWrite(ctx.supabase, input.sessionId, access, SNAPSHOT_GRACE_MS);

      const { data: existing } = await ctx.supabase
        .from("messages")
        .select("id")
        .eq("sessionId", input.sessionId)
        .eq("contentType", "WHITEBOARD")
        .eq("content", input.drawingId)
        .single();

      const msgData = {
        sessionId: input.sessionId,
        role: "USER" as const,
        content: input.drawingId,
        contentType: "WHITEBOARD" as const,
        whiteboardData: {
          ...JSON.parse(input.snapshotData),
          label: input.label ?? "Drawing",
        },
        ...(input.imageDataUrl
          ? { whiteboardImageUrl: input.imageDataUrl }
          : {}),
      };

      let message;
      if (existing) {
        const { data } = await ctx.supabase
          .from("messages")
          .update(msgData)
          .eq("id", existing.id)
          .select()
          .single();
        message = data;
      } else {
        const { data } = await ctx.supabase
          .from("messages")
          .insert(msgData)
          .select()
          .single();
        message = data;
      }

      return { message };
    }),

  deleteWhiteboard: publicProcedure
    .input(
      z.object({
        sessionId: z.string(),
        drawingId: z.string(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await requireSessionAccess(input.sessionId, ctx);
      await ctx.supabase
        .from("messages")
        .delete()
        .eq("sessionId", input.sessionId)
        .eq("contentType", "WHITEBOARD")
        .eq("content", input.drawingId);

      return { success: true };
    }),

  saveCode: publicProcedure
    .input(
      z.object({
        sessionId: z.string(),
        snippetId: z.string(),
        label: z.string().optional(),
        snapshotData: z.string(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const access = await requireSessionAccess(input.sessionId, ctx);
      await assertParticipantCanWrite(ctx.supabase, input.sessionId, access, SNAPSHOT_GRACE_MS);

      const { data: existing } = await ctx.supabase
        .from("messages")
        .select("id")
        .eq("sessionId", input.sessionId)
        .eq("contentType", "CODE")
        .eq("content", input.snippetId)
        .single();

      const parsed = JSON.parse(input.snapshotData);
      const msgData = {
        sessionId: input.sessionId,
        role: "USER" as const,
        content: input.snippetId,
        contentType: "CODE" as const,
        whiteboardData: {
          ...parsed,
          label: input.label ?? "Code Snippet",
        },
      };

      let message;
      if (existing) {
        const { data } = await ctx.supabase
          .from("messages")
          .update(msgData)
          .eq("id", existing.id)
          .select()
          .single();
        message = data;
      } else {
        const { data } = await ctx.supabase
          .from("messages")
          .insert(msgData)
          .select()
          .single();
        message = data;
      }

      return { message };
    }),

  deleteCode: publicProcedure
    .input(
      z.object({
        sessionId: z.string(),
        snippetId: z.string(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await requireSessionAccess(input.sessionId, ctx);
      await ctx.supabase
        .from("messages")
        .delete()
        .eq("sessionId", input.sessionId)
        .eq("contentType", "CODE")
        .eq("content", input.snippetId);

      return { success: true };
    }),

  updateCurrentQuestion: publicProcedure
    .input(
      z.object({
        sessionId: z.string(),
        questionId: z.string(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const access = await requireSessionAccess(input.sessionId, ctx);
      await assertParticipantCanWrite(ctx.supabase, input.sessionId, access);
      await ctx.supabase
        .from("sessions")
        .update({
          currentQuestionId: input.questionId,
          lastActivityAt: new Date().toISOString(),
        })
        .eq("id", input.sessionId);
      return { success: true };
    }),

  complete: publicProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      await requireSessionAccess(input.id, ctx);
      const { data: session } = await ctx.supabase
        .from("sessions")
        .select("id, startedAt")
        .eq("id", input.id)
        .single();

      if (!session) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      const { data: firstMsg } = await ctx.supabase
        .from("messages")
        .select("timestamp")
        .eq("sessionId", input.id)
        .order("timestamp", { ascending: true })
        .limit(1)
        .single();

      const actualStart = firstMsg?.timestamp
        ? new Date(firstMsg.timestamp).getTime()
        : new Date(session.startedAt).getTime();
      const now = new Date();
      const duration = Math.round((now.getTime() - actualStart) / 1000);

      const { error: completionError } = await ctx.supabase
        .from("sessions")
        .update({
          status: "COMPLETED" as const,
          completedAt: now.toISOString(),
          startedAt: new Date(actualStart).toISOString(),
          totalDurationSeconds: duration,
        })
        .eq("id", input.id);

      if (completionError) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: completionError.message });

      return { success: true };
    }),

  reportAntiCheatingViolation: publicProcedure
    .input(
      z.object({
        sessionId: z.string(),
        violation: z.object({
          type: z.enum([
            "page_departure", "paste", "multi_screen", "tab_switch", "focus_lost", "copy", "cut",
            "multiple_faces", "no_face", "looking_away", "second_voice", "proctoring_unavailable",
          ]),
          timestamp: z.number(),
          detail: z.string().max(300).optional(),
          durationMs: z.number().int().min(0).max(3_600_000).optional(),
        }),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await requireSessionAccess(input.sessionId, ctx);
      if (!takeToken(`anti-cheating:${input.sessionId}`, VIOLATION_REPORTS_PER_MINUTE, 60_000)) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Too many integrity events" });
      }
      const entry = stampViolation(input.violation);

      // Atomic append (jsonb ||) that also refuses finished sessions; see
      // migration 010. Falls back to read-modify-write if it isn't deployed yet.
      const { data: outcome, error } = await ctx.supabase.rpc("append_anti_cheating_violation", {
        p_session_id: input.sessionId,
        p_violation: entry,
        p_max_entries: MAX_VIOLATION_LOG_ENTRIES,
      });
      if (!error) {
        if (outcome === "not_found") {
          throw new TRPCError({ code: "NOT_FOUND", message: "Session not found" });
        }
        if (outcome === "inactive") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Session is no longer active" });
        }
        return outcome === "capped" ? { success: true, capped: true } : { success: true };
      }
      if (error.code !== "PGRST202" && error.code !== "42883") {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Could not record event" });
      }

      const { data: session } = await ctx.supabase
        .from("sessions")
        .select("antiCheatingLog, status, completedAt")
        .eq("id", input.sessionId)
        .single();

      if (!session) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Session not found" });
      }
      if (!sessionWriteAllowed(session)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Session is no longer active" });
      }

      const log = Array.isArray(session.antiCheatingLog) ? session.antiCheatingLog : [];
      // Bound the log so a misbehaving client can't grow it without limit.
      if (log.length >= MAX_VIOLATION_LOG_ENTRIES) return { success: true, capped: true };
      log.push(entry);

      await ctx.supabase
        .from("sessions")
        .update({ antiCheatingLog: log })
        .eq("id", input.sessionId);

      return { success: true };
    }),

  listAll: protectedProcedure
    .input(
      z.object({
        status: z
          .enum(["IN_PROGRESS", "COMPLETED", "ABANDONED"])
          .optional(),
        limit: z.number().min(1).max(100).default(50),
      }),
    )
    .query(async ({ ctx, input }) => {
      // Get interviews accessible via org membership
      const { data: memberships } = await ctx.supabase
        .from("organization_members")
        .select("workspaceId")
        .eq("userId", ctx.user.id);

      const orgIds = (memberships ?? []).map(
        (m: { workspaceId: string }) => m.workspaceId,
      );
      if (orgIds.length === 0) return { sessions: [] };

      const { data: projects } = await ctx.supabase
        .from("projects")
        .select("id")
        .in("organizationId", orgIds);

      const allProjIds = (projects ?? []).map((p: { id: string }) => p.id);
      const projectIds = await filterAccessibleProjectIds(ctx.supabase, allProjIds, ctx.user.id);
      if (projectIds.length === 0) return { sessions: [] };

      const { data: userInterviews } = await ctx.supabase
        .from("interviews")
        .select("id")
        .in("projectId", projectIds);

      const interviewIds = (userInterviews ?? []).map((i: { id: string }) => i.id);
      if (interviewIds.length === 0) return { sessions: [] };

      let query = ctx.supabase
        .from("sessions")
        .select(
          "*, interview:interviews!inner(id, title, chatEnabled, voiceEnabled, videoEnabled), messages(id)",
        )
        .in("interviewId", interviewIds)
        .order("createdAt", { ascending: false })
        .limit(input.limit);

      if (input.status) {
        query = query.eq("status", input.status);
      }

      const { data: raw } = await query;

      const sessions = (raw ?? []).map((s) => ({
        ...s,
        _count: {
          messages: (s.messages as { id: string }[])?.length ?? 0,
        },
      }));

      return { sessions };
    }),

  listByInterview: protectedProcedure
    .input(
      z.object({
        interviewId: z.string(),
        status: z
          .enum(["IN_PROGRESS", "COMPLETED", "ABANDONED"])
          .optional(),
        limit: z.number().min(1).max(100).default(20),
        cursor: z.string().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const { data: interview } = await ctx.supabase
        .from("interviews")
        .select("id, projectId, project:projects!inner(organizationId)")
        .eq("id", input.interviewId)
        .single();

      if (!interview) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      const project = interview.project as unknown as { organizationId: string };
      const { data: membership } = await ctx.supabase
        .from("organization_members")
        .select("role")
        .eq("workspaceId", project.organizationId)
        .eq("userId", ctx.user.id)
        .single();

      if (!membership) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You are not a member of this organization" });
      }

      const projAccess = await hasProjectAccess(ctx.supabase, interview.projectId, ctx.user.id);
      if (!projAccess) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You do not have access to this project" });
      }

      const limit = input.limit;

      let query = ctx.supabase
        .from("sessions")
        .select("*, messages(id)")
        .eq("interviewId", input.interviewId)
        .order("createdAt", { ascending: false })
        .limit(limit + 1);

      if (input.status) {
        query = query.eq("status", input.status);
      }

      const { data: raw } = await query;
      const rows = raw ?? [];

      const sessions = rows.slice(0, limit).map((s) => ({
        ...s,
        _count: {
          messages: (s.messages as { id: string }[])?.length ?? 0,
        },
      }));

      let nextCursor: string | undefined;
      if (rows.length > limit) {
        nextCursor = rows[limit - 1].id;
      }

      return { sessions, nextCursor };
    }),

  saveRecording: publicProcedure
    .input(
      z.object({
        sessionId: z.string(),
        audioRecordingUrl: z.string().optional(),
        audioDuration: z.number().nullable().optional(),
        segmentIndex: z.number().optional(),
        screenshots: z
          .array(
            z.object({
              url: z.string(),
              path: z.string(),
              timestamp: z.string(),
              type: z.enum(["camera", "screen"]),
            }),
          )
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const access = await requireSessionAccess(input.sessionId, ctx);
      // Recordings finish uploading as the session ends, hence the longer grace.
      await assertParticipantCanWrite(ctx.supabase, input.sessionId, access, RECORDING_GRACE_MS);
      const needsExistingMedia =
        input.screenshots !== undefined || input.audioRecordingUrl !== undefined;
      const { data: storedSession, error: mediaReadError } = needsExistingMedia
        ? await ctx.supabase
            .from("sessions")
            .select("audioRecordingUrl, audioRecordings, screenshots")
            .eq("id", input.sessionId)
            .single()
        : { data: null, error: null };

      if (mediaReadError) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: mediaReadError.message });

      const updateData: Record<string, unknown> = {};
      const shouldReplacePrimaryRecording = input.audioRecordingUrl
        ? shouldReplaceRecordingReference(
            storedSession?.audioRecordingUrl as string | null | undefined,
            input.audioRecordingUrl,
          )
        : true;
      if (input.audioRecordingUrl && shouldReplacePrimaryRecording) {
        updateData.audioRecordingUrl = input.audioRecordingUrl;
      }
      if (input.audioDuration !== undefined && shouldReplacePrimaryRecording) {
        updateData.audioDuration = input.audioDuration;
      }
      if (input.screenshots !== undefined) {
        updateData.screenshots = mergeScreenshotEntries(
          (storedSession?.screenshots ?? []) as SessionScreenshotEntry[],
          input.screenshots,
        );
      }

      if (input.audioRecordingUrl && input.segmentIndex !== undefined) {
        const entry: SessionRecordingEntry = {
          url: input.audioRecordingUrl,
          duration: input.audioDuration ?? null,
          segmentIndex: input.segmentIndex,
          timestamp: new Date().toISOString(),
        };
        updateData.audioRecordings = mergeRecordingEntries(
          (storedSession?.audioRecordings ?? []) as SessionRecordingEntry[],
          entry,
        );
      }

      if (Object.keys(updateData).length === 0) {
        return { success: true };
      }

      const { error } = await ctx.supabase
        .from("sessions")
        .update(updateData)
        .eq("id", input.sessionId);

      if (error) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: error.message,
        });
      }

      return { success: true };
    }),

  deleteMany: protectedProcedure
    .input(z.object({ ids: z.array(z.string()).min(1).max(500) }))
    .mutation(async ({ ctx, input }) => {
      const { data: sessions } = await ctx.supabase
        .from("sessions")
        .select("id, interview:interviews!inner(projectId, project:projects!inner(organizationId))")
        .in("id", input.ids);

      await Promise.all(
        (sessions ?? []).map(async (s) => {
          const interviewData = s.interview as unknown as {
            projectId: string;
            project: { organizationId: string };
          };
          const orgId = interviewData?.project?.organizationId;
          if (!orgId) {
            throw new TRPCError({ code: "NOT_FOUND" });
          }
          const { data: membership } = await ctx.supabase
            .from("organization_members")
            .select("role")
            .eq("workspaceId", orgId)
            .eq("userId", ctx.user.id)
            .single();

          if (!membership) {
            throw new TRPCError({
              code: "FORBIDDEN",
              message: "Not authorized to delete these sessions",
            });
          }

          const projAccess = await hasProjectAccess(ctx.supabase, interviewData.projectId, ctx.user.id);
          if (!projAccess) {
            throw new TRPCError({
              code: "FORBIDDEN",
              message: "Not authorized to delete these sessions",
            });
          }

          // Viewers can read results but must not delete students' sessions.
          const role = await getEffectiveProjectRole(
            ctx.supabase,
            interviewData.projectId,
            ctx.user.id,
            membership.role as MemberRole,
          );
          assertMinRole(role, "MEMBER");
        })
      );

      await ctx.supabase.from("sessions").delete().in("id", input.ids);

      return { deleted: input.ids.length };
    }),
});
