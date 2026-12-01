/** Practice-mode helpers for CODING questions. */

export type StarterCode = { language?: string; code?: string } | null | undefined;

export function isCodingQuestion(question: { type?: string | null } | null | undefined): boolean {
  return (question?.type ?? "").toUpperCase() === "CODING";
}

/** Starter code to pre-fill the answer box with, when the question has some. */
export function starterDraftFor(
  question: { type?: string | null; starterCode?: StarterCode } | null | undefined,
): string {
  if (!isCodingQuestion(question)) return "";
  const code = question?.starterCode?.code;
  return typeof code === "string" ? code : "";
}

const CODE_LINE =
  /[{};]\s*$|^\s*(?:def|class|import|from|return|if|elif|else|for|while|public|private|static|void|int|let|const|var|function|#include|using|package|try|catch|switch|case)\b|=>|\+\+|!==?|==|:\s*$|^\s{2,}\S/;

/**
 * True when an answer is source code rather than prose, so it can be shown in a
 * monospace block. Works on saved answers too (resumed sessions), so it does not
 * rely on the question type.
 */
export function looksLikeCode(text: string): boolean {
  const lines = text.split("\n").filter((line) => line.trim());
  if (lines.length < 3) return false;
  const codeLines = lines.filter((line) => CODE_LINE.test(line)).length;
  return codeLines / lines.length >= 0.5;
}
