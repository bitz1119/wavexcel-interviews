"use client";

import { useCallback, useRef } from "react";

import { CodeEditorCanvas, type CodeEditorCanvasRef } from "@/components/code-editor/code-editor-canvas";
import { CodeRunPanel } from "@/components/code-editor/code-run-panel";

/** Editor + Run/Submit panel; the functional test mocks the codeRunner API. */
export const HARNESS_SESSION_ID = "11111111-1111-4111-8111-111111111111";
export const HARNESS_QUESTION_ID = "22222222-2222-4222-8222-222222222222";

const INITIAL_DATA = JSON.stringify({
  code: "import sys\nprint(sum(map(int, sys.stdin.read().split())))\n",
  language: "python",
});

export function CodeRunnerFunctionalHarness() {
  const ref = useRef<CodeEditorCanvasRef>(null);
  const getSource = useCallback(() => {
    const snap = ref.current?.getSnapshotData();
    if (!snap) return null;
    const parsed = JSON.parse(snap) as { code: string; language: string };
    return { code: parsed.code, language: parsed.language };
  }, []);

  return (
    <main className="flex h-screen flex-col p-4">
      <div className="min-h-0 flex-1">
        <CodeEditorCanvas ref={ref} initialData={INITIAL_DATA} fillParent />
      </div>
      <CodeRunPanel sessionId={HARNESS_SESSION_ID} questionId={HARNESS_QUESTION_ID} getSource={getSource} />
    </main>
  );
}
