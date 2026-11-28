import { z } from "zod";

/** Limits that keep one submission cheap for the runner. */
export const MAX_TEST_CASES = 20;
export const MAX_CASE_TEXT = 10_000;
export const MAX_SOURCE_BYTES = 64_000;

export const testCaseSchema = z.object({
  input: z.string().max(MAX_CASE_TEXT),
  expectedOutput: z.string().max(MAX_CASE_TEXT),
  hidden: z.boolean().default(false),
});

export const testCasesSchema = z.array(testCaseSchema).max(MAX_TEST_CASES);

export type TestCase = z.infer<typeof testCaseSchema>;

/** Parses whatever is stored in questions."testCases"; bad data becomes []. */
export function parseTestCases(raw: unknown): TestCase[] {
  const parsed = testCasesSchema.safeParse(raw);
  return parsed.success ? parsed.data : [];
}

/** What a student may see: visible cases in full, hidden cases only counted. */
export function publicTestCases(cases: TestCase[]): {
  visible: Array<{ input: string; expectedOutput: string }>;
  hiddenCount: number;
} {
  return {
    visible: cases.filter((c) => !c.hidden).map(({ input, expectedOutput }) => ({ input, expectedOutput })),
    hiddenCount: cases.filter((c) => c.hidden).length,
  };
}

/**
 * Compares program output with the expected output the way most judges do:
 * line endings, trailing spaces on each line and trailing blank lines are
 * ignored; everything else must match exactly.
 */
export function normalizeOutput(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/, ""))
    .join("\n")
    .replace(/\n+$/, "");
}

export function outputsMatch(actual: string, expected: string): boolean {
  return normalizeOutput(actual) === normalizeOutput(expected);
}

/**
 * Removes test cases from question rows before they reach a student's browser.
 * The Run panel fetches the visible (sample) cases separately; hidden ones
 * stay on the server.
 */
export function withoutTestCases<Q extends Record<string, unknown>>(questions: Q[] | null | undefined): Q[] {
  return (questions ?? []).map((q) => {
    if (!("testCases" in q)) return q;
    const { testCases: _omit, ...rest } = q;
    void _omit;
    return rest as Q;
  });
}

/** Same, for an interview row that embeds `questions`. */
export function interviewForParticipant<I>(interview: I): I {
  if (!interview || typeof interview !== "object") return interview;
  const i = interview as Record<string, unknown>;
  if (!Array.isArray(i.questions)) return interview;
  return { ...i, questions: withoutTestCases(i.questions as Record<string, unknown>[]) } as I;
}
