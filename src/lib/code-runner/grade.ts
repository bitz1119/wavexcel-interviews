import type { RunRequest, RunResult, RunStatus } from "./judge0";
import { outputsMatch, type TestCase } from "./test-cases";

export type CaseStatus = RunStatus | "wrong_answer" | "passed";

export interface CaseResult {
  index: number;
  hidden: boolean;
  passed: boolean;
  status: CaseStatus;
  timeMs: number | null;
  /** Only filled for visible cases — hidden case contents never leave the server. */
  input?: string;
  expectedOutput?: string;
  stdout?: string;
  stderr?: string;
}

export interface GradeResult {
  passed: number;
  total: number;
  /** Compiler output or runner error shown above the case list. */
  message: string;
  status: "passed" | "failed" | "compile_error" | "runner_error";
  cases: CaseResult[];
}

export type Runner = (req: RunRequest) => Promise<RunResult>;

const DETAIL_CHARS = 2_000;
const clip = (s: string) => (s.length > DETAIL_CHARS ? `${s.slice(0, DETAIL_CHARS)}…` : s);

function toCaseResult(index: number, tc: TestCase, run: RunResult): CaseResult {
  const passed = run.status === "ok" && outputsMatch(run.stdout, tc.expectedOutput);
  const status: CaseStatus = passed ? "passed" : run.status === "ok" ? "wrong_answer" : run.status;
  const base: CaseResult = { index, hidden: tc.hidden, passed, status, timeMs: run.timeMs };
  if (tc.hidden) return base;
  return {
    ...base,
    input: clip(tc.input),
    expectedOutput: clip(tc.expectedOutput),
    stdout: clip(run.stdout),
    stderr: clip(run.stderr),
  };
}

/**
 * Runs `source` against each test case. The first case runs alone so a
 * compile error (or an unreachable runner) stops the whole batch without
 * spending runner time on the rest; the others run `concurrency` at a time.
 */
export async function gradeSubmission(
  source: string,
  languageId: number,
  cases: TestCase[],
  runner: Runner,
  concurrency = 4,
): Promise<GradeResult> {
  if (cases.length === 0) {
    return { passed: 0, total: 0, message: "", status: "failed", cases: [] };
  }

  const first = await runner({ languageId, source, stdin: cases[0]!.input });
  if (first.status === "compile_error" || first.status === "runner_error") {
    return {
      passed: 0,
      total: cases.length,
      message: clip(first.message || first.stderr),
      status: first.status,
      cases: cases.map((tc, i) => ({
        index: i,
        hidden: tc.hidden,
        passed: false,
        status: first.status,
        timeMs: null,
      })),
    };
  }

  const results: CaseResult[] = new Array(cases.length);
  results[0] = toCaseResult(0, cases[0]!, first);

  let next = 1;
  const worker = async () => {
    while (next < cases.length) {
      const i = next++;
      const run = await runner({ languageId, source, stdin: cases[i]!.input });
      results[i] = toCaseResult(i, cases[i]!, run);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, cases.length - 1)) }, worker));

  const passed = results.filter((r) => r.passed).length;
  const runnerFailure = results.find((r) => r.status === "runner_error");
  return {
    passed,
    total: cases.length,
    message: runnerFailure ? "The code runner had a problem with some test cases. Please run again." : "",
    status: passed === cases.length ? "passed" : runnerFailure ? "runner_error" : "failed",
    cases: results,
  };
}

/** One-line summary used in AI prompts and reports. */
export function describeGrade(g: Pick<GradeResult, "passed" | "total" | "status">): string {
  if (g.status === "compile_error") return `did not compile (0/${g.total} tests)`;
  if (g.status === "runner_error") return `could not be fully tested (${g.passed}/${g.total} tests passed)`;
  return `${g.passed}/${g.total} tests passed`;
}
