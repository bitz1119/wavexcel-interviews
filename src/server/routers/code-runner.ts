import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { gradeSubmission } from "@/lib/code-runner/grade";
import { RUNNABLE_LANGUAGES, isRunnableLanguage } from "@/lib/code-runner/languages";
import { runOnJudge0, runnerConfigFromEnv, type RunResult } from "@/lib/code-runner/judge0";
import { isWandboxUrl, runOnWandbox } from "@/lib/code-runner/wandbox";
import {
  MAX_CASE_TEXT,
  MAX_SOURCE_BYTES,
  parseTestCases,
  publicTestCases,
  testCasesSchema,
  type TestCase,
} from "@/lib/code-runner/test-cases";
import { takeToken } from "@/lib/public-rate-limit";
import type { StoredCodeResult } from "@/lib/code-runner/report";
import { requireSessionAccess } from "../session-access";
import { protectedProcedure, publicProcedure, router } from "../trpc";

const TEN_MINUTES = 10 * 60_000;
const RUNS_PER_SESSION = Number(process.env.CODE_RUNS_PER_SESSION) || 60;
const RUNS_PER_IP = Number(process.env.CODE_RUNS_PER_IP) || 600;
const PREVIEWS_PER_USER = 60;

const sourceInput = z.object({
  language: z.string().refine(isRunnableLanguage, "This language cannot be run"),
  code: z
    .string()
    .min(1, "Write some code first")
    .refine((c) => Buffer.byteLength(c, "utf8") <= MAX_SOURCE_BYTES, "Code is too long to run"),
});


function getRunner() {
  const config = runnerConfigFromEnv();
  if (!config) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Code execution isn't set up for this institute yet. Your code is still saved.",
    });
  }
  // CODE_RUNNER_URL=https://wandbox.org uses the free public Wandbox service;
  // anything else is a Judge0 server (self-hosted or RapidAPI).
  const run = isWandboxUrl(config.url) ? runOnWandbox : runOnJudge0;
  return (req: Parameters<typeof runOnJudge0>[0]): Promise<RunResult> => run(req, config);
}

function rateLimit(keys: Array<[string, number]>) {
  for (const [key, limit] of keys) {
    if (!takeToken(key, limit, TEN_MINUTES)) {
      throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Too many runs — please wait a minute and try again." });
    }
  }
}

type Ctx = Parameters<typeof requireSessionAccess>[1] & {
  supabase: NonNullable<Parameters<typeof requireSessionAccess>[1]["supabase"]>;
  clientIp?: string;
};

/** Loads a CODING question that belongs to the session's interview. */
async function loadSessionQuestion(ctx: Ctx, sessionId: string, questionId: string) {
  const access = await requireSessionAccess(sessionId, ctx);
  const { data: session } = await ctx.supabase
    .from("sessions")
    .select("id, status, interviewId, codeResults")
    .eq("id", sessionId)
    .single();
  if (!session) throw new TRPCError({ code: "NOT_FOUND", message: "Session not found" });

  const { data: question } = await ctx.supabase
    .from("questions")
    .select("id, type, testCases")
    .eq("id", questionId)
    .eq("interviewId", session.interviewId)
    .single();
  if (!question) throw new TRPCError({ code: "NOT_FOUND", message: "Question not found in this interview" });

  return {
    access,
    session: session as { id: string; status: string; codeResults: unknown },
    testCases: parseTestCases(question.testCases),
  };
}

function storedResults(raw: unknown): Record<string, StoredCodeResult> {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, StoredCodeResult>) : {};
}

export const codeRunnerRouter = router({
  /** What the student's Run panel needs for one question. */
  getForQuestion: publicProcedure
    .input(z.object({ sessionId: z.string().uuid(), questionId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const { testCases, session } = await loadSessionQuestion(ctx as Ctx, input.sessionId, input.questionId);
      return {
        runnerConfigured: runnerConfigFromEnv() !== null,
        languages: Object.entries(RUNNABLE_LANGUAGES).map(([value, l]) => ({ value, label: l.label })),
        ...publicTestCases(testCases),
        lastResult: storedResults(session.codeResults)[input.questionId] ?? null,
      };
    }),

  /** "Run": sample (visible) cases, or the student's own input. Not saved. */
  run: publicProcedure
    .input(
      sourceInput.extend({
        sessionId: z.string().uuid(),
        questionId: z.string().uuid(),
        customInput: z.string().max(MAX_CASE_TEXT).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { testCases } = await loadSessionQuestion(ctx as Ctx, input.sessionId, input.questionId);
      const runner = getRunner();
      rateLimit([
        [`code-run-session:${input.sessionId}`, RUNS_PER_SESSION],
        [`code-run-ip:${(ctx as Ctx).clientIp ?? "unknown"}`, RUNS_PER_IP],
      ]);
      const languageId = RUNNABLE_LANGUAGES[input.language as keyof typeof RUNNABLE_LANGUAGES].judge0Id;

      if (input.customInput !== undefined) {
        const r = await runner({ languageId, source: input.code, stdin: input.customInput });
        return { kind: "custom" as const, run: r };
      }
      const visible: TestCase[] = testCases.filter((c) => !c.hidden);
      if (visible.length === 0) {
        // No sample cases: just run the program once with empty input.
        const r = await runner({ languageId, source: input.code, stdin: "" });
        return { kind: "custom" as const, run: r };
      }
      return { kind: "grade" as const, grade: await gradeSubmission(input.code, languageId, visible, runner) };
    }),

  /** "Submit": every case including hidden ones; the result is saved for the report. */
  submit: publicProcedure
    .input(sourceInput.extend({ sessionId: z.string().uuid(), questionId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const { session, testCases, access } = await loadSessionQuestion(c, input.sessionId, input.questionId);
      if (access === "participant" && session.status !== "IN_PROGRESS") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "This interview has already ended." });
      }
      if (testCases.length === 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "This question has no test cases to submit against." });
      }
      const runner = getRunner();
      rateLimit([
        [`code-run-session:${input.sessionId}`, RUNS_PER_SESSION],
        [`code-run-ip:${c.clientIp ?? "unknown"}`, RUNS_PER_IP],
      ]);
      const languageId = RUNNABLE_LANGUAGES[input.language as keyof typeof RUNNABLE_LANGUAGES].judge0Id;
      const grade = await gradeSubmission(input.code, languageId, testCases, runner);

      // Only real attempts are recorded; a runner outage shouldn't count against the student.
      if (grade.status !== "runner_error" && access === "participant") {
        const { data: fresh } = await c.supabase
          .from("sessions")
          .select("codeResults")
          .eq("id", input.sessionId)
          .single();
        const all = storedResults(fresh?.codeResults);
        const prev = all[input.questionId];
        all[input.questionId] = {
          language: input.language,
          passed: grade.passed,
          total: grade.total,
          status: grade.status,
          attempts: (prev?.attempts ?? 0) + 1,
          submittedAt: new Date().toISOString(),
          cases: grade.cases.map((r) => ({ passed: r.passed, status: r.status, timeMs: r.timeMs, hidden: r.hidden })),
        };
        await c.supabase.from("sessions").update({ codeResults: all }).eq("id", input.sessionId);
      }
      return { grade };
    }),

  /** Faculty: check draft test cases against a reference solution while editing a question. */
  preview: protectedProcedure
    .input(sourceInput.extend({ testCases: testCasesSchema.min(1, "Add at least one test case") }))
    .mutation(async ({ ctx, input }) => {
      const runner = getRunner();
      rateLimit([[`code-preview-user:${ctx.user.id}`, PREVIEWS_PER_USER]]);
      const languageId = RUNNABLE_LANGUAGES[input.language as keyof typeof RUNNABLE_LANGUAGES].judge0Id;
      // Faculty see every case in full, including hidden ones.
      const cases = input.testCases.map((tc) => ({ ...tc, hidden: false }));
      const grade = await gradeSubmission(input.code, languageId, cases, runner);
      return { grade };
    }),

  status: publicProcedure.query(() => ({ runnerConfigured: runnerConfigFromEnv() !== null })),
});
