"use client";

import { useState } from "react";
import { CheckCircle2, ChevronDown, ChevronUp, Loader2, Lock, Play, Send, XCircle } from "lucide-react";

import { trpc } from "@/lib/trpc/client";
import { isRunnableLanguage, languageRunHint, RUNNABLE_LANGUAGES } from "@/lib/code-runner/languages";
import type { CaseResult, GradeResult } from "@/lib/code-runner/grade";
import type { RunResult } from "@/lib/code-runner/judge0";
import { cn } from "@/lib/utils";

interface CodeRunPanelProps {
  sessionId: string;
  questionId: string;
  /** Reads the editor at click time. */
  getSource: () => { code: string; language: string } | null;
  dark?: boolean;
}

type Output =
  | { kind: "grade"; grade: GradeResult; submitted: boolean }
  | { kind: "custom"; run: RunResult }
  | { kind: "error"; message: string };

const STATUS_LABEL: Record<string, string> = {
  passed: "Passed",
  wrong_answer: "Wrong answer",
  ok: "Ran",
  compile_error: "Compilation error",
  runtime_error: "Runtime error",
  time_limit: "Time limit exceeded",
  memory_limit: "Memory limit exceeded",
  runner_error: "Runner problem",
};

function Pre({ label, text, tone }: { label: string; text: string; tone?: "bad" }) {
  return (
    <div className="min-w-0">
      <div className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</div>
      <pre
        className={cn(
          "max-h-28 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/40 px-2 py-1 font-mono text-[11px]",
          tone === "bad" && "border-red-500/30 text-red-600 dark:text-red-300",
        )}
      >
        {text === "" ? <span className="italic text-muted-foreground">(empty)</span> : text}
      </pre>
    </div>
  );
}

function CaseRow({ c }: { c: CaseResult }) {
  const [open, setOpen] = useState(!c.passed && !c.hidden);
  return (
    <div className="rounded-lg border" data-testid="code-run-case" data-passed={c.passed}>
      <button
        type="button"
        onClick={() => !c.hidden && setOpen((o) => !o)}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs"
      >
        {c.passed ? (
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
        ) : (
          <XCircle className="h-3.5 w-3.5 shrink-0 text-red-500" />
        )}
        <span className="font-medium">
          {c.hidden ? `Hidden test ${c.index + 1}` : `Test ${c.index + 1}`}
        </span>
        {c.hidden && <Lock className="h-3 w-3 text-muted-foreground" />}
        <span className={cn("ml-auto", c.passed ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400")}>
          {STATUS_LABEL[c.status] ?? c.status}
        </span>
        {c.timeMs != null && <span className="text-muted-foreground">{c.timeMs} ms</span>}
        {!c.hidden && (open ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />)}
      </button>
      {open && !c.hidden && (
        <div className="grid gap-2 border-t px-2.5 py-2 sm:grid-cols-3">
          <Pre label="Input" text={c.input ?? ""} />
          <Pre label="Expected" text={c.expectedOutput ?? ""} />
          <Pre label="Your output" text={c.stdout ?? ""} tone={c.passed ? undefined : "bad"} />
          {c.stderr ? (
            <div className="sm:col-span-3">
              <Pre label="Error" text={c.stderr} tone="bad" />
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

export function CodeRunPanel({ sessionId, questionId, getSource, dark }: CodeRunPanelProps) {
  const [expanded, setExpanded] = useState(true);
  const [tab, setTab] = useState<"tests" | "custom">("tests");
  const [customInput, setCustomInput] = useState("");
  const [output, setOutput] = useState<Output | null>(null);

  const info = trpc.codeRunner.getForQuestion.useQuery(
    { sessionId, questionId },
    { retry: false, refetchOnWindowFocus: false },
  );
  const run = trpc.codeRunner.run.useMutation();
  const submit = trpc.codeRunner.submit.useMutation({
    onSuccess: () => void info.refetch(),
  });
  const busy = run.isLoading || submit.isLoading;

  if (info.isError || !info.data) return null;
  const { runnerConfigured, visible, hiddenCount, lastResult } = info.data;
  const totalCases = visible.length + hiddenCount;

  const readSource = (): { code: string; language: string } | null => {
    const src = getSource();
    if (!src || !src.code.trim()) {
      setOutput({ kind: "error", message: "Write your solution in the editor first." });
      return null;
    }
    if (!isRunnableLanguage(src.language)) {
      const names = Object.values(RUNNABLE_LANGUAGES).map((l) => l.label).join(", ");
      setOutput({ kind: "error", message: `${src.language} can't be run. Pick one of: ${names}.` });
      return null;
    }
    return src;
  };

  const onRun = async () => {
    const src = readSource();
    if (!src) return;
    setExpanded(true);
    try {
      const res = await run.mutateAsync({
        sessionId,
        questionId,
        ...src,
        ...(tab === "custom" ? { customInput } : {}),
      });
      setOutput(res.kind === "grade" ? { kind: "grade", grade: res.grade, submitted: false } : { kind: "custom", run: res.run });
    } catch (err) {
      setOutput({ kind: "error", message: (err as Error).message });
    }
  };

  const onSubmit = async () => {
    const src = readSource();
    if (!src) return;
    setExpanded(true);
    setTab("tests");
    try {
      const res = await submit.mutateAsync({ sessionId, questionId, ...src });
      setOutput({ kind: "grade", grade: res.grade, submitted: true });
    } catch (err) {
      setOutput({ kind: "error", message: (err as Error).message });
    }
  };

  const hint = languageRunHint(getSource()?.language ?? "");

  return (
    <div
      data-testid="code-run-panel"
      className={cn(
        "flex shrink-0 flex-col border-t",
        dark ? "border-zinc-800 bg-zinc-950 text-zinc-100" : "bg-card",
      )}
    >
      <div className="flex flex-wrap items-center gap-2 px-3 py-1.5">
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
          aria-expanded={expanded}
        >
          {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          {totalCases > 0 ? `Tests · ${visible.length} sample${hiddenCount ? ` + ${hiddenCount} hidden` : ""}` : "Run code"}
        </button>
        {lastResult && (
          <span
            data-testid="code-last-result"
            className={cn(
              "rounded-full px-2 py-0.5 text-[11px] font-medium",
              lastResult.passed === lastResult.total
                ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "bg-amber-500/10 text-amber-700 dark:text-amber-300",
            )}
          >
            Submitted: {lastResult.passed}/{lastResult.total}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={onRun}
            disabled={!runnerConfigured || busy}
            className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors hover:bg-muted disabled:opacity-50"
          >
            {run.isLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            Run
          </button>
          {totalCases > 0 && (
            <button
              type="button"
              onClick={onSubmit}
              disabled={!runnerConfigured || busy}
              className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              {submit.isLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              Submit
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="max-h-[38vh] space-y-2 overflow-y-auto border-t px-3 py-2" data-testid="code-run-output">
          {!runnerConfigured ? (
            <p className="text-xs text-muted-foreground">
              Running code isn&apos;t set up for this interview yet — your code is still saved and reviewed.
            </p>
          ) : (
            <>
              <div className="flex items-center gap-3 text-xs">
                {(["tests", "custom"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTab(t)}
                    className={cn(
                      "border-b-2 pb-0.5 font-medium",
                      tab === t ? "border-primary text-foreground" : "border-transparent text-muted-foreground",
                    )}
                  >
                    {t === "tests" ? "Test results" : "Custom input"}
                  </button>
                ))}
                {hint && <span className="ml-auto hidden text-[11px] text-muted-foreground md:inline">{hint}</span>}
              </div>

              {tab === "custom" && (
                <textarea
                  value={customInput}
                  onChange={(e) => setCustomInput(e.target.value)}
                  placeholder="Input your program reads from stdin…"
                  rows={3}
                  className="w-full resize-y rounded-md border bg-background px-2 py-1 font-mono text-xs outline-none focus:ring-1 focus:ring-ring"
                />
              )}

              {output?.kind === "error" && (
                <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                  {output.message}
                </p>
              )}

              {output?.kind === "custom" && (
                <div className="space-y-2">
                  <div className="text-xs font-medium">
                    {STATUS_LABEL[output.run.status] ?? output.run.status}
                    {output.run.timeMs != null && <span className="ml-2 text-muted-foreground">{output.run.timeMs} ms</span>}
                  </div>
                  <Pre label="Output" text={output.run.stdout} />
                  {(output.run.stderr || output.run.message) && (
                    <Pre label="Error" text={output.run.message || output.run.stderr} tone="bad" />
                  )}
                </div>
              )}

              {output?.kind === "grade" && (
                <div className="space-y-1.5">
                  <div
                    data-testid="code-grade-summary"
                    className={cn(
                      "text-xs font-semibold",
                      output.grade.status === "passed" ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400",
                    )}
                  >
                    {output.grade.status === "compile_error"
                      ? "Compilation error"
                      : `${output.grade.passed}/${output.grade.total} ${output.submitted ? "tests" : "sample tests"} passed`}
                    {output.submitted && output.grade.status !== "runner_error" && (
                      <span className="ml-2 font-normal text-muted-foreground">Submission saved</span>
                    )}
                  </div>
                  {output.grade.message && <Pre label="Details" text={output.grade.message} tone="bad" />}
                  {output.grade.status !== "compile_error" &&
                    output.grade.cases.map((c) => <CaseRow key={c.index} c={c} />)}
                </div>
              )}

              {!output && tab === "tests" && (
                <div className="space-y-1.5">
                  {visible.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      No sample tests for this question. Use Custom input to try your program.
                    </p>
                  ) : (
                    visible.map((tc, i) => (
                      <div key={i} className="grid gap-2 rounded-lg border px-2.5 py-2 sm:grid-cols-2">
                        <Pre label={`Sample ${i + 1} input`} text={tc.input} />
                        <Pre label="Expected output" text={tc.expectedOutput} />
                      </div>
                    ))
                  )}
                  {hiddenCount > 0 && (
                    <p className="text-[11px] text-muted-foreground">
                      {hiddenCount} hidden test{hiddenCount === 1 ? "" : "s"} also run when you Submit.
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
