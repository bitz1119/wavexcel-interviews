/**
 * Canned Judge0 stand-in for local UI checks and tests. It NEVER executes the
 * submitted code: it answers with the catalog's expected output for a known
 * stdin when the source no longer contains "TODO", and a wrong answer otherwise.
 *
 *   npx tsx tests/fixtures/mock-judge0.ts   # listens on 127.0.0.1:2358
 */
import http from "node:http";

import { SUBJECTS } from "../../src/lib/subject-catalog";

const known = new Map<string, string>();
for (const s of SUBJECTS) for (const q of s.questions) for (const c of q.testCases ?? []) known.set(c.input, c.expectedOutput);

const b64 = (s: string) => Buffer.from(s).toString("base64");
const unb64 = (s?: string | null) => (s ? Buffer.from(s, "base64").toString() : "");

export function mockJudge0Response(body: { source_code?: string; stdin?: string }) {
  const source = unb64(body.source_code);
  const stdin = unb64(body.stdin);
  if (source.includes("SYNTAX_ERROR")) {
    return { status: { id: 6, description: "Compilation Error" }, compile_output: b64("SyntaxError: invalid syntax"), time: null };
  }
  const solved = !source.includes("TODO") && known.has(stdin);
  return { status: { id: 3, description: "Accepted" }, stdout: b64(`${solved ? known.get(stdin) : "-1"}\n`), stderr: null, time: "0.012", memory: 9000 };
}

export function startMockJudge0(port = 2358) {
  return http
    .createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        if (req.method !== "POST" || !req.url?.startsWith("/submissions")) {
          res.writeHead(404).end();
          return;
        }
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(mockJudge0Response(JSON.parse(raw || "{}"))));
      });
    })
    .listen(port, "127.0.0.1");
}

if (process.argv[1]?.endsWith("mock-judge0.ts")) {
  startMockJudge0();
  console.log("mock judge0 on 127.0.0.1:2358 (canned answers, no code execution)");
}
