import assert from "node:assert/strict";
import test from "node:test";

import { runnerConfigFromEnv } from "../src/lib/code-runner/judge0";
import { RUNNABLE_LANGUAGES } from "../src/lib/code-runner/languages";
import {
  WandboxThrottle,
  adaptJavaSource,
  isWandboxUrl,
  mapWandboxResponse,
  pickCompilers,
  resetWandboxCompilerCache,
  resetWandboxThrottle,
  runOnWandbox,
} from "../src/lib/code-runner/wandbox";

test("CODE_RUNNER_URL=https://wandbox.org selects Wandbox with a longer timeout", () => {
  assert.equal(isWandboxUrl("https://wandbox.org"), true);
  assert.equal(isWandboxUrl("https://judge0-ce.p.rapidapi.com"), false);
  assert.equal(isWandboxUrl("http://10.160.0.5:2358"), false);
  assert.equal(runnerConfigFromEnv({ CODE_RUNNER_URL: "https://wandbox.org" })?.requestTimeoutMs, 25_000);
  assert.equal(runnerConfigFromEnv({ CODE_RUNNER_URL: "http://judge0:2358" })?.requestTimeoutMs, 20_000);
});

test("newest stable compiler is picked per language; HEAD builds are skipped", () => {
  const picked = pickCompilers([
    { name: "cpython-head", language: "Python" },
    { name: "cpython-3.14.10", language: "Python" },
    { name: "cpython-3.12.16", language: "Python" },
    { name: "openjdk-jdk-22+36", language: "Java" },
  ]);
  assert.equal(picked.get("Python"), "cpython-3.14.10");
  assert.equal(picked.get("Java"), "openjdk-jdk-22+36");
});

test("Java: top-level public types lose `public` so prog.java compiles; line numbers unchanged", () => {
  const src = "import java.util.*;\n\npublic class Main {\n  public static void main(String[] a) {}\n  public static final class Node {}\n}\npublic final record Pair(int a, int b) {}\n";
  const out = adaptJavaSource(src);
  assert.match(out, /^class Main \{/m);
  assert.match(out, /^final record Pair/m);
  assert.match(out, /public static void main/, "methods keep public");
  assert.equal(out.split("\n").length, src.split("\n").length);
});

test("Wandbox responses map to run statuses", () => {
  const ok = mapWandboxResponse({ status: "0", program_output: "0 1\n", program_error: "" }, "python");
  assert.equal(ok.status, "ok");
  assert.equal(ok.stdout, "0 1\n");

  const cpp = mapWandboxResponse({ status: "1", compiler_error: "prog.cc:1:20: error: 'x' was not declared" }, "cpp");
  assert.equal(cpp.status, "compile_error");
  assert.match(cpp.message, /not declared/);

  const pySyntax = mapWandboxResponse({ status: "1", program_error: '  File "prog.py", line 1\n    def f(:\nSyntaxError: invalid syntax\n' }, "python");
  assert.equal(pySyntax.status, "compile_error");

  const crash = mapWandboxResponse({ status: "1", program_error: "ValueError: boom" }, "python");
  assert.equal(crash.status, "runtime_error");

  const killed = mapWandboxResponse({ status: "137", program_output: "" }, "python");
  assert.equal(killed.status, "time_limit");
});

test("throttle: at most N per minute, queues briefly, refuses when the wait is too long", async () => {
  let now = 0;
  const slept: number[] = [];
  const t = new WandboxThrottle(3, 45_000, () => now, async (ms) => { slept.push(ms); now += ms; });
  const task = async () => "ran";
  for (let i = 0; i < 3; i++) assert.equal(await t.schedule(task), "ran");
  now = 20_000;
  assert.equal(await t.schedule(task), "ran", "4th waits until the oldest request leaves the window");
  assert.deepEqual(slept, [40_000]);

  // After a 429 the block lasts a minute: longer than the queue allows → refused at once.
  t.noteRateLimited();
  assert.equal(await t.schedule(task), null);
});

test("runOnWandbox: maps results, sends Java without `public`, and reports 429 as busy", async () => {
  process.env.WANDBOX_MAX_PER_MINUTE = "100";
  resetWandboxThrottle();
  resetWandboxCompilerCache();
  const sent: Array<{ url: string; body?: Record<string, unknown> }> = [];
  let mode: "ok" | "429" = "ok";
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    if (url.endsWith("/api/list.json")) {
      return Response.json([{ name: "openjdk-jdk-21+35", language: "Java" }, { name: "cpython-3.12.16", language: "Python" }]);
    }
    sent.push({ url, body: JSON.parse(String(init?.body)) });
    if (mode === "429") return new Response("Too Many Requests", { status: 429 });
    return Response.json({ status: "0", program_output: "42\n", program_error: "" });
  }) as unknown as typeof fetch;
  const config = { ...runnerConfigFromEnv({ CODE_RUNNER_URL: "https://wandbox.org" })!, fetchImpl };

  const java = await runOnWandbox(
    { languageId: RUNNABLE_LANGUAGES.java.judge0Id, source: "public class Main { public static void main(String[] a) {} }", stdin: "21" },
    config,
  );
  assert.equal(java.status, "ok");
  assert.equal(java.stdout, "42\n");
  assert.equal(sent[0]!.body!.compiler, "openjdk-jdk-21+35");
  assert.equal(sent[0]!.body!.stdin, "21");
  assert.match(String(sent[0]!.body!.code), /^class Main/);
  assert.equal(sent[0]!.body!.save, false);

  mode = "429";
  const busy = await runOnWandbox({ languageId: RUNNABLE_LANGUAGES.python.judge0Id, source: "print(1)", stdin: "" }, config);
  assert.equal(busy.status, "runner_error");
  assert.match(busy.message, /busy/);

  // Blocked for a minute: the next run is refused immediately, without calling Wandbox.
  const before = sent.length;
  const again = await runOnWandbox({ languageId: RUNNABLE_LANGUAGES.python.judge0Id, source: "print(1)", stdin: "" }, config);
  assert.equal(again.status, "runner_error");
  assert.equal(sent.length, before);
  resetWandboxThrottle();
  delete process.env.WANDBOX_MAX_PER_MINUTE;
});

test("a slow request is reported as a time limit", async () => {
  resetWandboxThrottle();
  resetWandboxCompilerCache();
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    if (url.endsWith("/api/list.json")) return Response.json([]);
    return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
  }) as unknown as typeof fetch;
  const config = { ...runnerConfigFromEnv({ CODE_RUNNER_URL: "https://wandbox.org" })!, fetchImpl, requestTimeoutMs: 50 };
  const r = await runOnWandbox({ languageId: RUNNABLE_LANGUAGES.python.judge0Id, source: "while True: pass", stdin: "" }, config);
  assert.equal(r.status, "time_limit");
  resetWandboxThrottle();
});
