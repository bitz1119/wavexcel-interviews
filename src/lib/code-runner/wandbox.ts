/**
 * Code runner backed by Wandbox (https://wandbox.org), a free public compiler
 * service that needs no account or key. Selected when CODE_RUNNER_URL points
 * at wandbox.org. Test cases (including hidden ones) stay on our server: only
 * the student's code and one test input are sent per run.
 *
 * Trade-offs versus a self-hosted Judge0: no uptime guarantee or SLA, CPU/memory
 * limits are Wandbox's own (runaway programs are killed after roughly 30 s, so we
 * stop waiting earlier), and student code is sent to a third party.
 *
 * Rate limit (measured Dec 2026): about 10 requests, then this server's IP is
 * refused (HTTP 429) for ~60 s. Every student shares that budget, and each test
 * case is one request (Submit on a 6-case question = 6). So all requests go
 * through one site-wide queue: one at a time, at most WANDBOX_MAX_PER_MINUTE
 * (default 9) per minute, waiting up to WANDBOX_MAX_QUEUE_WAIT_MS (default 45 s)
 * before reporting that the runner is busy. Fine for demos and light practice,
 * not for a whole class submitting at once.
 */
import type { RunRequest, RunResult, RunnerConfig } from "./judge0";
import { RUNNABLE_LANGUAGES, type RunnableLanguage } from "./languages";

const MAX_OUTPUT_CHARS = 20_000;
const LIST_TTL_MS = 6 * 60 * 60 * 1000;
const WINDOW_MS = 60_000;

function envNumber(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Site-wide throttle for Wandbox: requests run one at a time, at most `maxPerWindow`
 * per minute, and after a 429 nothing is sent until the block should have lifted.
 */
export class WandboxThrottle {
  private sent: number[] = [];
  private blockedUntil = 0;
  private tail: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly maxPerWindow: number,
    private readonly maxQueueWaitMs: number,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  /** Mark Wandbox as refusing requests for a full window (after HTTP 429). */
  noteRateLimited(): void {
    this.blockedUntil = this.now() + WINDOW_MS;
  }

  /** How long a request would have to wait right now before it may be sent. */
  waitNeeded(): number {
    const t = this.now();
    this.sent = this.sent.filter((at) => t - at < WINDOW_MS);
    const byWindow = this.sent.length >= this.maxPerWindow ? this.sent[0]! + WINDOW_MS - t : 0;
    return Math.max(0, byWindow, this.blockedUntil - t);
  }

  /** Runs `task` when allowed, or returns null if that would take longer than the queue allows. */
  async schedule<T>(task: () => Promise<T>): Promise<T | null> {
    const queuedAt = this.now();
    const run = async (): Promise<T | null> => {
      const wait = this.waitNeeded();
      if (this.now() - queuedAt + wait > this.maxQueueWaitMs) return null;
      if (wait > 0) await this.sleep(wait);
      this.sent.push(this.now());
      return task();
    };
    const result = this.tail.then(run, run);
    this.tail = result.catch(() => undefined);
    return result;
  }
}

let sharedThrottle: WandboxThrottle | null = null;
/** Test hook: start the site-wide throttle afresh (re-reads its env settings). */
export function resetWandboxThrottle(): void {
  sharedThrottle = null;
}
function throttle(): WandboxThrottle {
  sharedThrottle ??= new WandboxThrottle(
    envNumber("WANDBOX_MAX_PER_MINUTE", 9),
    envNumber("WANDBOX_MAX_QUEUE_WAIT_MS", 45_000),
  );
  return sharedThrottle;
}

const BUSY_MESSAGE =
  "The free code runner is busy right now (shared limit of about 10 runs a minute). Please run again in a minute.";

/** Wandbox's "language" field for each runnable editor language. */
const WANDBOX_LANGUAGE: Record<RunnableLanguage, string> = {
  python: "Python",
  javascript: "JavaScript",
  typescript: "TypeScript",
  java: "Java",
  cpp: "C++",
  c: "C",
  go: "Go",
  rust: "Rust",
  shell: "Bash script",
};

/** Used when the compiler list cannot be fetched. */
const FALLBACK_COMPILER: Record<RunnableLanguage, string> = {
  python: "cpython-3.12.16",
  javascript: "nodejs-20.17.0",
  typescript: "typescript-5.6.2",
  java: "openjdk-jdk-21+35",
  cpp: "gcc-13.2.0",
  c: "gcc-13.2.0-c",
  go: "go-1.26.11",
  rust: "rust-1.95.0",
  shell: "bash",
};

export function isWandboxUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "wandbox.org" || host.endsWith(".wandbox.org");
  } catch {
    return false;
  }
}

function languageForJudge0Id(id: number): RunnableLanguage | null {
  for (const [lang, meta] of Object.entries(RUNNABLE_LANGUAGES)) {
    if (meta.judge0Id === id) return lang as RunnableLanguage;
  }
  return null;
}

type WandboxCompiler = { name: string; language: string };

let compilerCache: { at: number; byLanguage: Map<string, string> } | null = null;

/** Newest stable (non-HEAD) compiler per language, from Wandbox's list (newest first). */
export function pickCompilers(list: WandboxCompiler[]): Map<string, string> {
  const byLanguage = new Map<string, string>();
  for (const c of list) {
    if (!c?.name || !c.language || /head|dev|nightly/i.test(c.name)) continue;
    if (!byLanguage.has(c.language)) byLanguage.set(c.language, c.name);
  }
  return byLanguage;
}

async function compilerFor(lang: RunnableLanguage, config: RunnerConfig): Promise<string> {
  const now = Date.now();
  if (!compilerCache || now - compilerCache.at > LIST_TTL_MS) {
    try {
      const res = await (config.fetchImpl ?? fetch)(`${config.url}/api/list.json`, {
        headers: { "User-Agent": "WaveXcel-Interviews code runner" },
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) compilerCache = { at: now, byLanguage: pickCompilers((await res.json()) as WandboxCompiler[]) };
    } catch {
      // Keep the previous list (or fall back below).
    }
  }
  return compilerCache?.byLanguage.get(WANDBOX_LANGUAGE[lang]) ?? FALLBACK_COMPILER[lang];
}

/** Test hook: forget the cached compiler list. */
export function resetWandboxCompilerCache(): void {
  compilerCache = null;
}

/**
 * Wandbox saves Java as prog.java, so a top-level `public class Main` fails to
 * compile. Dropping `public` from top-level types is harmless in a single file;
 * Wandbox then runs whichever class has main. Line numbers are unchanged.
 */
export function adaptJavaSource(source: string): string {
  return source.replace(
    /\bpublic\s+((?:(?:abstract|final|sealed|non-sealed|strictfp)\s+)*)(class|interface|enum|record)\b/g,
    "$1$2",
  );
}

const clip = (s: unknown) => (typeof s === "string" ? s.slice(0, MAX_OUTPUT_CHARS) : "");

interface WandboxResponse {
  status?: string;
  signal?: string;
  compiler_error?: string;
  compiler_message?: string;
  program_output?: string;
  program_error?: string;
  program_message?: string;
}

/** Map a Wandbox compile.json response to our RunResult. */
export function mapWandboxResponse(body: WandboxResponse, lang: RunnableLanguage): RunResult {
  const stdout = clip(body.program_output);
  const stderr = clip(body.program_error);
  const compilerError = clip(body.compiler_error);
  const exit = body.status ?? "";
  const signal = body.signal ?? "";
  const base = { stdout, stderr, timeMs: null, memoryKb: null };

  if (compilerError && exit !== "0" && !stdout) {
    return { ...base, status: "compile_error", message: compilerError };
  }
  // Interpreted languages report syntax errors as a failed run.
  if (
    exit !== "0" &&
    !stdout &&
    ((lang === "python" && /\b(SyntaxError|IndentationError|TabError):/.test(stderr)) ||
      ((lang === "javascript" || lang === "typescript") && /\bSyntaxError:/.test(stderr)))
  ) {
    return { ...base, status: "compile_error", message: stderr };
  }
  if (exit === "137" || /kill|xcpu|cpu time/i.test(signal)) {
    return {
      ...base,
      status: "time_limit",
      message: "Stopped: the program ran too long or used too much memory.",
    };
  }
  if (exit === "0" && !signal) {
    return { ...base, status: "ok", message: "" };
  }
  return { ...base, status: "runtime_error", message: signal ? `Terminated by ${signal}` : "" };
}

export async function runOnWandbox(req: RunRequest, config: RunnerConfig): Promise<RunResult> {
  const lang = languageForJudge0Id(req.languageId);
  if (!lang) return runnerError("This language can't be run on the public code runner.");

  const compiler = await compilerFor(lang, config);
  const code = lang === "java" ? adaptJavaSource(req.source) : req.source;
  const result = await throttle().schedule(() => compileOnce(compiler, code, req.stdin, lang, config));
  if (result === null) return runnerError(BUSY_MESSAGE);
  if (result === RATE_LIMITED) {
    // Refused despite the throttle (other traffic, or Wandbox changed its limit).
    // The block lasts about a minute; hold everything back until then so other
    // students get the busy message straight away instead of piling up.
    throttle().noteRateLimited();
    return runnerError(BUSY_MESSAGE);
  }
  return result;
}

const RATE_LIMITED = Symbol("rate-limited");

async function compileOnce(
  compiler: string,
  code: string,
  stdin: string,
  lang: RunnableLanguage,
  config: RunnerConfig,
): Promise<RunResult | typeof RATE_LIMITED> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.requestTimeoutMs);
  try {
    const res = await (config.fetchImpl ?? fetch)(`${config.url}/api/compile.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "WaveXcel-Interviews code runner" },
      body: JSON.stringify({ compiler, code, stdin, save: false }),
      signal: controller.signal,
      redirect: "error",
    });
    if (res.status === 429) return RATE_LIMITED;
    if (!res.ok) return runnerError(`Code runner returned HTTP ${res.status}`);
    return mapWandboxResponse((await res.json()) as WandboxResponse, lang);
  } catch (err) {
    if (controller.signal.aborted) {
      // Wandbox only kills runaway programs after ~30 s; report it as a time limit.
      return {
        status: "time_limit",
        stdout: "",
        stderr: "",
        message: `Stopped after ${Math.round(config.requestTimeoutMs / 1000)} s: check for an infinite loop or a very slow solution.`,
        timeMs: null,
        memoryKb: null,
      };
    }
    return runnerError(`Code runner unreachable: ${(err as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
}

function runnerError(message: string): RunResult {
  return { status: "runner_error", stdout: "", stderr: "", message, timeMs: null, memoryKb: null };
}
