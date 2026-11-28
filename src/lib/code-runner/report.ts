import { describeGrade } from "./grade";

/** Shape stored per question in sessions."codeResults" (see code-runner router). */
export interface StoredCodeResult {
  language: string;
  passed: number;
  total: number;
  status: "passed" | "failed" | "compile_error" | "runner_error";
  attempts: number;
  submittedAt: string;
  cases: Array<{ passed: boolean; status: string; timeMs: number | null; hidden: boolean }>;
}

export function parseCodeResults(raw: unknown): Record<string, StoredCodeResult> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, StoredCodeResult> = {};
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    const r = v as Partial<StoredCodeResult> | null;
    if (r && typeof r.passed === "number" && typeof r.total === "number" && r.total > 0) {
      out[id] = {
        language: String(r.language ?? ""),
        passed: r.passed,
        total: r.total,
        status: r.status ?? (r.passed === r.total ? "passed" : "failed"),
        attempts: typeof r.attempts === "number" ? r.attempts : 1,
        submittedAt: String(r.submittedAt ?? ""),
        cases: Array.isArray(r.cases) ? r.cases : [],
      };
    }
  }
  return out;
}

/** "7/10 tests passed in python (2 submissions)" — or null when nothing was submitted. */
export function codeResultLine(raw: unknown, questionId: string | undefined | null): string | null {
  if (!questionId) return null;
  const r = parseCodeResults(raw)[questionId];
  if (!r) return null;
  const subs = `${r.attempts} submission${r.attempts === 1 ? "" : "s"}`;
  return `${describeGrade(r)} in ${r.language} (${subs})`;
}

/** Lines for the AI report prompt, one per CODING question that was submitted. */
export function codeResultsForReport(
  raw: unknown,
  questions: Array<{ id?: string; text: string; order?: number }> | null | undefined,
): string[] {
  const results = parseCodeResults(raw);
  return (questions ?? []).flatMap((q, i) => {
    const line = codeResultLine(results, q.id);
    if (!line) return [];
    const title = q.text.length > 80 ? `${q.text.slice(0, 80)}…` : q.text;
    return [`Q${i + 1} "${title}": ${line}`];
  });
}
