"use client";

import { useState } from "react";
import { CheckCircle2, EyeOff, FlaskConical, Loader2, Plus, Trash2, XCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { MAX_TEST_CASES, type TestCase } from "@/lib/code-runner/test-cases";
import { isRunnableLanguage } from "@/lib/code-runner/languages";
import type { GradeResult } from "@/lib/code-runner/grade";
import { trpc } from "@/lib/trpc/client";
import { cn } from "@/lib/utils";

interface TestCasesEditorProps {
  value: TestCase[];
  onChange: (next: TestCase[]) => void;
  /** Language used to check a reference solution (the starter-code language). */
  language: string;
}

const box =
  "w-full resize-y rounded-md border bg-background px-2 py-1 font-mono text-xs outline-none focus:ring-1 focus:ring-ring";

/**
 * Faculty editor for stdin/stdout test cases. Sample cases are shown to
 * students; hidden cases only run on Submit. A reference solution can be
 * checked against the cases before saving (it is not stored).
 */
export function TestCasesEditor({ value, onChange, language }: TestCasesEditorProps) {
  const [solution, setSolution] = useState("");
  const [check, setCheck] = useState<GradeResult | { error: string } | null>(null);
  const status = trpc.codeRunner.status.useQuery(undefined, { staleTime: 60_000 });
  const preview = trpc.codeRunner.preview.useMutation();

  const set = (i: number, patch: Partial<TestCase>) =>
    onChange(value.map((tc, j) => (j === i ? { ...tc, ...patch } : tc)));

  const runCheck = async () => {
    setCheck(null);
    if (!isRunnableLanguage(language)) {
      setCheck({ error: `Set the starter code language to a runnable one (Python, Java, C++, C, JavaScript…) first.` });
      return;
    }
    try {
      const res = await preview.mutateAsync({ language, code: solution, testCases: value });
      setCheck(res.grade);
    } catch (err) {
      setCheck({ error: (err as Error).message });
    }
  };

  return (
    <div className="space-y-2" data-testid="test-cases-editor">
      <div className="flex items-center justify-between">
        <Label className="text-xs">Test cases</Label>
        <span className="text-[11px] text-muted-foreground">
          Input is sent to the program on stdin; output is compared line by line.
        </span>
      </div>

      {value.length === 0 && (
        <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
          No test cases yet. Add a couple of sample cases students can see and a few hidden ones for grading.
        </p>
      )}

      {value.map((tc, i) => (
        <div key={i} className="space-y-1.5 rounded-lg border p-2">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-medium">Case {i + 1}</span>
            <label className="ml-auto inline-flex items-center gap-1.5 text-muted-foreground">
              <EyeOff className="h-3 w-3" />
              Hidden
              <Switch
                checked={tc.hidden}
                onCheckedChange={(hidden) => set(i, { hidden })}
                aria-label={`Hide case ${i + 1} from students`}
              />
            </label>
            <button
              type="button"
              onClick={() => onChange(value.filter((_, j) => j !== i))}
              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-red-600"
              aria-label={`Delete case ${i + 1}`}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <textarea
              rows={2}
              className={box}
              placeholder="Input (stdin)"
              value={tc.input}
              onChange={(e) => set(i, { input: e.target.value })}
            />
            <textarea
              rows={2}
              className={box}
              placeholder="Expected output"
              value={tc.expectedOutput}
              onChange={(e) => set(i, { expectedOutput: e.target.value })}
            />
          </div>
        </div>
      ))}

      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={value.length >= MAX_TEST_CASES}
        onClick={() => onChange([...value, { input: "", expectedOutput: "", hidden: value.length >= 2 }])}
      >
        <Plus className="mr-1 h-3 w-3" />
        Add test case
      </Button>

      {value.length > 0 && status.data?.runnerConfigured && (
        <details className="rounded-lg border p-2 text-xs">
          <summary className="cursor-pointer font-medium">
            <FlaskConical className="mr-1 inline h-3.5 w-3.5" />
            Check the cases with your own solution
          </summary>
          <div className="mt-2 space-y-2">
            <textarea
              rows={6}
              className={box}
              placeholder={`Paste a working ${language} solution (not saved, not shown to students)`}
              value={solution}
              onChange={(e) => setSolution(e.target.value)}
            />
            <Button type="button" size="sm" onClick={runCheck} disabled={!solution.trim() || preview.isLoading}>
              {preview.isLoading && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
              Run all cases
            </Button>
            {check && "error" in check && <p className="text-red-600 dark:text-red-400">{check.error}</p>}
            {check && !("error" in check) && (
              <div className="space-y-1">
                <p className={cn("font-medium", check.status === "passed" ? "text-emerald-600" : "text-red-600")}>
                  {check.status === "compile_error" ? "Compilation error" : `${check.passed}/${check.total} cases pass`}
                </p>
                {check.message && <pre className="whitespace-pre-wrap text-red-600">{check.message}</pre>}
                {check.cases.map((c) => (
                  <div key={c.index} className="flex items-start gap-1.5">
                    {c.passed ? (
                      <CheckCircle2 className="mt-0.5 h-3 w-3 text-emerald-500" />
                    ) : (
                      <XCircle className="mt-0.5 h-3 w-3 text-red-500" />
                    )}
                    <span>
                      Case {c.index + 1}
                      {!c.passed && c.stdout !== undefined && (
                        <span className="text-muted-foreground"> — got “{c.stdout.slice(0, 120)}”</span>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </details>
      )}
      {value.length > 0 && status.data && !status.data.runnerConfigured && (
        <p className="text-[11px] text-muted-foreground">
          Code execution isn&apos;t configured on this server (CODE_RUNNER_URL), so students can&apos;t run tests yet.
        </p>
      )}
    </div>
  );
}
