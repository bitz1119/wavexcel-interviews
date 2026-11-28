import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { gradeSubmission, describeGrade, type Runner } from "../src/lib/code-runner/grade";
import { mapJudge0Status, runOnJudge0, runnerConfigFromEnv, type RunnerConfig } from "../src/lib/code-runner/judge0";
import { isRunnableLanguage, RUNNABLE_LANGUAGES } from "../src/lib/code-runner/languages";
import { codeResultLine, codeResultsForReport, parseCodeResults } from "../src/lib/code-runner/report";
import {
  interviewForParticipant,
  normalizeOutput,
  outputsMatch,
  parseTestCases,
  publicTestCases,
  type TestCase,
} from "../src/lib/code-runner/test-cases";
import { SUBJECTS, buildSubjectInterview } from "../src/lib/subject-catalog";

const cases: TestCase[] = [
  { input: "1 2", expectedOutput: "3", hidden: false },
  { input: "5 5", expectedOutput: "10", hidden: false },
  { input: "-1 1", expectedOutput: "0", hidden: true },
];

/** Fake runner that "executes" an adder program, optionally buggy. */
function adder(opts: { bug?: boolean; compileError?: boolean; calls?: string[] } = {}): Runner {
  return async ({ stdin }) => {
    opts.calls?.push(stdin);
    if (opts.compileError) {
      return { status: "compile_error", stdout: "", stderr: "", message: "SyntaxError: bad", timeMs: null, memoryKb: null };
    }
    const [a, b] = stdin.split(" ").map(Number);
    const sum = opts.bug && a! < 0 ? 999 : a! + b!;
    return { status: "ok", stdout: `${sum}\n`, stderr: "", message: "", timeMs: 12, memoryKb: 1000 };
  };
}

describe("output comparison", () => {
  it("ignores line endings, trailing spaces and trailing blank lines", () => {
    assert.equal(normalizeOutput("1 2 \r\n3\t\n\n"), "1 2\n3");
    assert.ok(outputsMatch("5\n", "5"));
    assert.ok(outputsMatch("a \nb\n\n", "a\nb"));
  });

  it("still detects real differences", () => {
    assert.equal(outputsMatch("5 4", "54"), false);
    assert.equal(outputsMatch(" 5", "5"), false, "leading spaces matter");
    assert.equal(outputsMatch("5\n6", "5"), false);
  });
});

describe("test case parsing and visibility", () => {
  it("drops malformed stored data", () => {
    assert.deepEqual(parseTestCases("nope"), []);
    assert.deepEqual(parseTestCases([{ input: 1 }]), []);
    assert.deepEqual(parseTestCases([{ input: "1", expectedOutput: "2" }]), [{ input: "1", expectedOutput: "2", hidden: false }]);
  });

  it("never exposes hidden cases to students", () => {
    const pub = publicTestCases(cases);
    assert.equal(pub.hiddenCount, 1);
    assert.equal(pub.visible.length, 2);
    assert.ok(!JSON.stringify(pub).includes("-1 1"));
  });

  it("strips testCases from interview rows sent to participants", () => {
    const row = { id: "i1", title: "T", questions: [{ id: "q1", text: "Q", testCases: cases }, { id: "q2", text: "R" }] };
    const safe = interviewForParticipant(row);
    assert.ok(!JSON.stringify(safe).includes("expectedOutput"));
    assert.equal(safe.questions.length, 2);
    assert.equal(safe.title, "T");
    assert.ok("testCases" in row.questions[0]!, "original row is not mutated");
  });
});

describe("gradeSubmission", () => {
  it("passes a correct solution on every case", async () => {
    const g = await gradeSubmission("code", 71, cases, adder());
    assert.equal(g.status, "passed");
    assert.equal(g.passed, 3);
    assert.equal(describeGrade(g), "3/3 tests passed");
  });

  it("reports wrong answers and hides hidden-case details", async () => {
    const g = await gradeSubmission("code", 71, cases, adder({ bug: true }));
    assert.equal(g.status, "failed");
    assert.equal(g.passed, 2);
    const hidden = g.cases[2]!;
    assert.equal(hidden.status, "wrong_answer");
    assert.equal(hidden.input, undefined);
    assert.equal(hidden.expectedOutput, undefined);
    assert.equal(hidden.stdout, undefined);
    assert.equal(g.cases[0]!.stdout, "3\n");
  });

  it("stops after the first case on a compile error", async () => {
    const calls: string[] = [];
    const g = await gradeSubmission("code", 71, cases, adder({ compileError: true, calls }));
    assert.equal(g.status, "compile_error");
    assert.equal(calls.length, 1);
    assert.match(g.message, /SyntaxError/);
    assert.equal(describeGrade(g), "did not compile (0/3 tests)");
  });

  it("keeps result order with concurrent runs", async () => {
    const many: TestCase[] = Array.from({ length: 9 }, (_, i) => ({ input: `${i} 1`, expectedOutput: `${i + 1}`, hidden: false }));
    const g = await gradeSubmission("code", 71, many, async (req) => {
      await new Promise((r) => setTimeout(r, Math.random() * 10));
      return adder()(req);
    });
    assert.deepEqual(g.cases.map((c) => c.index), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
    assert.equal(g.passed, 9);
  });
});

describe("Judge0 client", () => {
  const config = (fetchImpl: typeof fetch, url = "http://judge0.local:2358"): RunnerConfig => ({
    url,
    authToken: "tok",
    cpuTimeLimitSec: 2,
    memoryLimitKb: 128000,
    requestTimeoutMs: 1000,
    fetchImpl,
  });

  it("sends base64 source/stdin with limits and decodes the result", async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const fake = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(
        JSON.stringify({
          stdout: Buffer.from("42\n").toString("base64"),
          stderr: null,
          compile_output: null,
          status: { id: 3, description: "Accepted" },
          time: "0.015",
          memory: 3200,
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const r = await runOnJudge0({ languageId: 71, source: "print(42)", stdin: "x" }, config(fake));
    assert.equal(r.status, "ok");
    assert.equal(r.stdout, "42\n");
    assert.equal(r.timeMs, 15);
    assert.ok(seen);
    const s = seen as { url: string; init: RequestInit };
    assert.match(s.url, /\/submissions\?base64_encoded=true&wait=true$/);
    const body = JSON.parse(String(s.init.body));
    assert.equal(Buffer.from(body.source_code, "base64").toString(), "print(42)");
    assert.equal(Buffer.from(body.stdin, "base64").toString(), "x");
    assert.equal(body.cpu_time_limit, 2);
    assert.equal((s.init.headers as Record<string, string>)["X-Auth-Token"], "tok");
  });

  it("uses RapidAPI headers for rapidapi.com hosts", async () => {
    let headers: Record<string, string> = {};
    const fake = (async (_u: string, init: RequestInit) => {
      headers = init.headers as Record<string, string>;
      return new Response(JSON.stringify({ status: { id: 3 } }), { status: 200 });
    }) as unknown as typeof fetch;
    await runOnJudge0({ languageId: 71, source: "", stdin: "" }, config(fake, "https://judge0-ce.p.rapidapi.com"));
    assert.equal(headers["X-RapidAPI-Key"], "tok");
    assert.equal(headers["X-RapidAPI-Host"], "judge0-ce.p.rapidapi.com");
  });

  it("turns HTTP and network failures into runner errors", async () => {
    const http500 = (async () => new Response("no", { status: 500 })) as unknown as typeof fetch;
    assert.equal((await runOnJudge0({ languageId: 71, source: "", stdin: "" }, config(http500))).status, "runner_error");
    const down = (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    const r = await runOnJudge0({ languageId: 71, source: "", stdin: "" }, config(down));
    assert.equal(r.status, "runner_error");
    assert.match(r.message, /unreachable/);
  });

  it("maps Judge0 statuses", () => {
    assert.equal(mapJudge0Status(3), "ok");
    assert.equal(mapJudge0Status(5), "time_limit");
    assert.equal(mapJudge0Status(6), "compile_error");
    assert.equal(mapJudge0Status(11), "runtime_error");
    assert.equal(mapJudge0Status(13), "runner_error");
  });

  it("is off unless CODE_RUNNER_URL is set", () => {
    assert.equal(runnerConfigFromEnv({}), null);
    const c = runnerConfigFromEnv({ CODE_RUNNER_URL: "http://j:2358/", CODE_RUNNER_CPU_TIME_LIMIT: "3" });
    assert.equal(c?.url, "http://j:2358");
    assert.equal(c?.cpuTimeLimitSec, 3);
  });
});

describe("report lines", () => {
  const stored = {
    q1: { language: "python", passed: 7, total: 10, status: "failed", attempts: 2, submittedAt: "x", cases: [] },
    q2: { language: "java", passed: 0, total: 4, status: "compile_error", attempts: 1, submittedAt: "x", cases: [] },
    junk: { nope: true },
  };

  it("summarises one question for the interviewer prompt", () => {
    assert.equal(codeResultLine(stored, "q1"), "7/10 tests passed in python (2 submissions)");
    assert.equal(codeResultLine(stored, "q3"), null);
    assert.deepEqual(Object.keys(parseCodeResults(stored)), ["q1", "q2"]);
  });

  it("lists submitted questions in order for the report prompt", () => {
    const lines = codeResultsForReport(stored, [
      { id: "q0", text: "Intro" },
      { id: "q1", text: "Two sum" },
      { id: "q2", text: "Reverse" },
    ]);
    assert.deepEqual(lines, [
      'Q2 "Two sum": 7/10 tests passed in python (2 submissions)',
      'Q3 "Reverse": did not compile (0/4 tests) in java (1 submission)',
    ]);
  });
});

describe("catalog coding questions", () => {
  it("graded questions have runnable starter code and both sample and hidden cases", () => {
    const graded = SUBJECTS.flatMap((s) => s.questions).filter((q) => q.testCases);
    assert.ok(graded.length >= 3);
    for (const q of graded) {
      assert.ok(q.starterCode && isRunnableLanguage(q.starterCode.language), q.text);
      assert.ok(q.testCases!.some((c) => !c.hidden) && q.testCases!.some((c) => c.hidden), q.text);
      assert.deepEqual(parseTestCases(q.testCases), q.testCases);
    }
    assert.ok(RUNNABLE_LANGUAGES.python.judge0Id > 0);
  });

  it("carries starter code and test cases into built interviews", () => {
    const dsa = SUBJECTS.find((s) => s.questions.some((q) => q.testCases))!;
    const built = buildSubjectInterview({ subjectIds: [dsa.id], level: 3, questionsPerSubject: 10 });
    const coding = built.questions.filter((q) => q.testCases);
    assert.ok(coding.length >= 1);
    assert.ok(coding.every((q) => q.starterCode?.language === "python"));
  });
});
