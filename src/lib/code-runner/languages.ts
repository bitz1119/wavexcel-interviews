/**
 * Editor languages that can be executed, mapped to Judge0 CE language ids
 * (https://ce.judge0.com/languages). Other editor languages (HTML, CSS, JSON,
 * Markdown…) can still be written but have no Run button.
 */
export const RUNNABLE_LANGUAGES = {
  python: { judge0Id: 71, label: "Python 3" },
  javascript: { judge0Id: 63, label: "JavaScript (Node.js)" },
  typescript: { judge0Id: 74, label: "TypeScript" },
  java: { judge0Id: 62, label: "Java" },
  cpp: { judge0Id: 54, label: "C++" },
  c: { judge0Id: 50, label: "C" },
  go: { judge0Id: 60, label: "Go" },
  rust: { judge0Id: 73, label: "Rust" },
  shell: { judge0Id: 46, label: "Bash" },
} as const;

export type RunnableLanguage = keyof typeof RUNNABLE_LANGUAGES;

export function isRunnableLanguage(language: string): language is RunnableLanguage {
  return Object.prototype.hasOwnProperty.call(RUNNABLE_LANGUAGES, language);
}

/** Short hint shown next to the Run button for languages with entry-point rules. */
export function languageRunHint(language: string): string | null {
  switch (language) {
    case "java":
      return "Use a public class named Main with a main method. Read input from System.in.";
    case "python":
      return "Read input with input() or sys.stdin and print the answer.";
    case "javascript":
    case "typescript":
      return "Read input from process.stdin (or require('fs').readFileSync(0)) and console.log the answer.";
    case "cpp":
    case "c":
      return "Read from stdin and write the answer to stdout.";
    default:
      return null;
  }
}
