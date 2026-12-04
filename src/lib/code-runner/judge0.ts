/**
 * Minimal client for a Judge0-compatible code execution server.
 *
 * Self-host Judge0 CE (see deploy/judge0/) and set CODE_RUNNER_URL, or point
 * it at the Judge0 RapidAPI endpoint with CODE_RUNNER_AUTH_TOKEN as the key.
 * CODE_RUNNER_URL=https://wandbox.org uses the free Wandbox service instead (wandbox.ts).
 * Student code only ever runs inside Judge0's sandbox, never on the web server.
 */

export type RunStatus =
  | "ok"
  | "compile_error"
  | "runtime_error"
  | "time_limit"
  | "memory_limit"
  | "runner_error";

export interface RunResult {
  status: RunStatus;
  stdout: string;
  stderr: string;
  /** Compiler output or runner message, when there is one. */
  message: string;
  timeMs: number | null;
  memoryKb: number | null;
}

export interface RunRequest {
  languageId: number;
  source: string;
  stdin: string;
}

export interface RunnerConfig {
  url: string;
  authToken?: string;
  cpuTimeLimitSec: number;
  memoryLimitKb: number;
  requestTimeoutMs: number;
  fetchImpl?: typeof fetch;
}

export class RunnerNotConfiguredError extends Error {
  constructor() {
    super("Code runner is not configured (set CODE_RUNNER_URL)");
    this.name = "RunnerNotConfiguredError";
  }
}

export function runnerConfigFromEnv(env: Record<string, string | undefined> = process.env): RunnerConfig | null {
  const url = env.CODE_RUNNER_URL?.trim();
  if (!url) return null;
  const num = (v: string | undefined, d: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : d;
  };
  return {
    url: url.replace(/\/+$/, ""),
    authToken: env.CODE_RUNNER_AUTH_TOKEN?.trim() || undefined,
    cpuTimeLimitSec: num(env.CODE_RUNNER_CPU_TIME_LIMIT, 2),
    memoryLimitKb: num(env.CODE_RUNNER_MEMORY_LIMIT_KB, 128_000),
    // Wandbox compiles on every request (TypeScript alone takes ~10 s) and only kills
    // runaway programs after ~30 s, so it gets a longer default.
    requestTimeoutMs: num(env.CODE_RUNNER_REQUEST_TIMEOUT_MS, /wandbox\.org/i.test(url) ? 25_000 : 20_000),
  };
}

const MAX_OUTPUT_CHARS = 20_000;

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const unb64 = (s: unknown) =>
  typeof s === "string" && s ? Buffer.from(s, "base64").toString("utf8").slice(0, MAX_OUTPUT_CHARS) : "";

function authHeaders(config: RunnerConfig): Record<string, string> {
  if (!config.authToken) return {};
  const host = new URL(config.url).hostname;
  if (host.endsWith("rapidapi.com")) {
    return { "X-RapidAPI-Key": config.authToken, "X-RapidAPI-Host": host };
  }
  return { "X-Auth-Token": config.authToken };
}

/** Judge0 status ids → our status. https://ce.judge0.com/statuses */
export function mapJudge0Status(id: number | undefined): RunStatus {
  switch (id) {
    case 3: // Accepted
    case 4: // Wrong Answer (only when expected_output is sent; we compare ourselves)
      return "ok";
    case 5:
      return "time_limit";
    case 6:
      return "compile_error";
    case 7:
    case 8:
    case 9:
    case 10:
    case 11:
    case 12:
      return "runtime_error";
    default:
      return "runner_error";
  }
}

export async function runOnJudge0(req: RunRequest, config: RunnerConfig): Promise<RunResult> {
  const doFetch = config.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.requestTimeoutMs);
  try {
    const res = await doFetch(`${config.url}/submissions?base64_encoded=true&wait=true`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders(config) },
      body: JSON.stringify({
        language_id: req.languageId,
        source_code: b64(req.source),
        stdin: b64(req.stdin),
        cpu_time_limit: config.cpuTimeLimitSec,
        wall_time_limit: config.cpuTimeLimitSec * 3,
        memory_limit: config.memoryLimitKb,
      }),
      signal: controller.signal,
      redirect: "error",
    });
    if (!res.ok) {
      return runnerError(`Code runner returned HTTP ${res.status}`);
    }
    const body = (await res.json()) as {
      stdout?: string | null;
      stderr?: string | null;
      compile_output?: string | null;
      message?: string | null;
      status?: { id?: number; description?: string };
      time?: string | null;
      memory?: number | null;
    };
    let status = mapJudge0Status(body.status?.id);
    const stderr = unb64(body.stderr);
    // Judge0 reports memory-limit kills as runtime errors (SIGKILL / SIGSEGV).
    if (status === "runtime_error" && /memory/i.test(`${stderr} ${unb64(body.message)}`)) {
      status = "memory_limit";
    }
    const time = body.time != null ? Number(body.time) : NaN;
    return {
      status,
      stdout: unb64(body.stdout),
      stderr,
      message: unb64(body.compile_output) || unb64(body.message) || (status === "runner_error" ? body.status?.description ?? "" : ""),
      timeMs: Number.isFinite(time) ? Math.round(time * 1000) : null,
      memoryKb: typeof body.memory === "number" ? body.memory : null,
    };
  } catch (err) {
    return runnerError(controller.signal.aborted ? "Code runner timed out" : `Code runner unreachable: ${(err as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
}

function runnerError(message: string): RunResult {
  return { status: "runner_error", stdout: "", stderr: "", message, timeMs: null, memoryKb: null };
}
