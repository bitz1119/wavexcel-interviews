/**
 * Sarvam AI text-to-speech (Bulbul) for the voice relay. Streams 16-bit PCM
 * over Sarvam's WebSocket API and falls back to the REST API when the stream
 * fails before any audio arrived. Output matches the relay's browser format:
 * mono PCM s16le at the requested sample rate (24 kHz by default).
 * Docs: https://docs.sarvam.ai/api-reference/text-to-speech/stream
 *       https://docs.sarvam.ai/api-reference/text-to-speech/convert
 */
import { WebSocket } from "ws";
import type { TtsChunkEvent } from "./volcengine-tts";

export const SARVAM_TTS_WS_URL = "wss://api.sarvam.ai/text-to-speech/ws";
export const SARVAM_TTS_REST_URL = "https://api.sarvam.ai/text-to-speech";
export const SARVAM_TTS_DEFAULT_MODEL = "bulbul:v3";
export const SARVAM_TTS_DEFAULT_SPEAKER = "shubh";
/** Per-message text limit on both APIs. */
export const SARVAM_TTS_MAX_TEXT = 2500;
const SARVAM_TTS_CONNECT_TIMEOUT_MS = 10_000;
/** Give up when no audio or completion event arrives for this long. */
const SARVAM_TTS_IDLE_TIMEOUT_MS = 20_000;

const TTS_LANGUAGES = new Set([
  "bn-IN", "en-IN", "gu-IN", "hi-IN", "kn-IN", "ml-IN", "mr-IN", "od-IN", "pa-IN", "ta-IN", "te-IN",
]);

/** Interview language → Sarvam TTS language_code (English for anything unsupported). */
export function resolveSarvamTtsLanguage(language?: string): string {
  const value = language?.trim().toLowerCase() || "";
  if (value === "hi" || value.startsWith("hi-") || value.includes("hindi") || value.includes("हिन्दी") || value.includes("हिंदी")) {
    return "hi-IN";
  }
  const asCode = /^([a-z]{2})-in$/.exec(value);
  if (asCode && TTS_LANGUAGES.has(`${asCode[1]}-IN`)) return `${asCode[1]}-IN`;
  return "en-IN";
}

export interface SarvamTtsOptions {
  apiKey: string;
  language?: string;
  speaker?: string;
  model?: string;
  /** 0.5–2.0 (1.0 = normal). */
  pace?: number;
  sampleRate?: number;
}

export function resolveSarvamPace(value: string | undefined): number | undefined {
  const raw = value?.trim();
  if (!raw) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) return undefined;
  return Math.min(2, Math.max(0.5, n));
}

/** Split long replies at sentence boundaries so each message stays under the API limit. */
export function splitSarvamText(text: string, max = SARVAM_TTS_MAX_TEXT): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= max) return [clean];
  const parts: string[] = [];
  let rest = clean;
  while (rest.length > max) {
    const window = rest.slice(0, max);
    const cut = Math.max(
      window.lastIndexOf(". "), window.lastIndexOf("? "), window.lastIndexOf("! "),
      window.lastIndexOf("। "), window.lastIndexOf("\n"),
    );
    const at = cut > max * 0.5 ? cut + 1 : (window.lastIndexOf(" ") > max * 0.5 ? window.lastIndexOf(" ") : max);
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

/** Strip a RIFF/WAV header when present and return the raw PCM payload. */
export function stripWavHeader(buf: Buffer): Buffer {
  if (buf.length < 12 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    return buf;
  }
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === "data") return buf.subarray(offset + 8, Math.min(buf.length, offset + 8 + size));
    offset += 8 + size + (size % 2);
  }
  return Buffer.alloc(0);
}

/** Keeps PCM16 chunks sample-aligned across network messages. */
export function createPcm16Aligner(): (chunk: Buffer) => Buffer {
  let carry = Buffer.alloc(0);
  return (chunk) => {
    const joined = carry.length ? Buffer.concat([carry, chunk]) : chunk;
    const usable = joined.length - (joined.length % 2);
    carry = Buffer.from(joined.subarray(usable));
    return joined.subarray(0, usable);
  };
}

function ttsConfig(options: SarvamTtsOptions) {
  return {
    language_code: resolveSarvamTtsLanguage(options.language),
    speaker: options.speaker?.trim() || SARVAM_TTS_DEFAULT_SPEAKER,
    ...(options.pace != null ? { pace: options.pace } : {}),
    speech_sample_rate: options.sampleRate ?? 24000,
    output_audio_codec: "linear16",
  };
}

function redact(message: string, apiKey: string): string {
  return apiKey ? message.replaceAll(apiKey, "[redacted]") : message;
}

type SocketFactory = (url: string, options: WebSocket.ClientOptions) => WebSocket;
const createSocket: SocketFactory = (url, options) => new WebSocket(url, options);

/** Async queue that turns socket callbacks into an async iterator. */
function createEventQueue<T>() {
  const items: T[] = [];
  let wake: (() => void) | null = null;
  let closed = false;
  return {
    push(item: T) { items.push(item); wake?.(); wake = null; },
    close() { closed = true; wake?.(); wake = null; },
    async *drain(): AsyncGenerator<T> {
      while (true) {
        if (items.length) { yield items.shift()!; continue; }
        if (closed) return;
        await new Promise<void>((r) => { wake = r; });
      }
    },
  };
}

type WsEvent =
  | { kind: "audio"; audio: Buffer }
  | { kind: "done" }
  | { kind: "error"; message: string };

async function* streamOverWebSocket(
  text: string,
  options: SarvamTtsOptions,
  signal: AbortSignal | undefined,
  socketFactory: SocketFactory,
): AsyncGenerator<WsEvent> {
  const url = new URL(SARVAM_TTS_WS_URL);
  url.searchParams.set("model", options.model?.trim() || SARVAM_TTS_DEFAULT_MODEL);
  url.searchParams.set("send_completion_event", "true");

  const queue = createEventQueue<WsEvent>();
  const ws = socketFactory(url.toString(), {
    headers: { "Api-Subscription-Key": options.apiKey },
    handshakeTimeout: SARVAM_TTS_CONNECT_TIMEOUT_MS,
  });
  let idle: NodeJS.Timeout | null = null;
  const bumpIdle = () => {
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => { queue.push({ kind: "error", message: "Sarvam TTS timed out" }); queue.close(); }, SARVAM_TTS_IDLE_TIMEOUT_MS);
  };
  const onAbort = () => queue.close();
  signal?.addEventListener("abort", onAbort, { once: true });

  ws.on("open", () => {
    bumpIdle();
    ws.send(JSON.stringify({ type: "config", data: ttsConfig(options) }));
    for (const part of splitSarvamText(text)) {
      ws.send(JSON.stringify({ type: "text", data: { text: part } }));
    }
    ws.send(JSON.stringify({ type: "flush" }));
  });
  ws.on("message", (raw: Buffer) => {
    bumpIdle();
    let msg: { type?: string; data?: { audio?: string; event_type?: string; message?: string } };
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (msg.type === "audio" && msg.data?.audio) {
      queue.push({ kind: "audio", audio: Buffer.from(msg.data.audio, "base64") });
    } else if (msg.type === "event" && msg.data?.event_type === "final") {
      queue.push({ kind: "done" });
      queue.close();
    } else if (msg.type === "error") {
      queue.push({ kind: "error", message: msg.data?.message || "Sarvam TTS error" });
      queue.close();
    }
  });
  ws.on("unexpected-response", (_req, res) => {
    res.resume();
    queue.push({ kind: "error", message: `Sarvam TTS handshake rejected: HTTP ${res.statusCode}` });
    queue.close();
  });
  ws.on("error", (err: Error) => { queue.push({ kind: "error", message: err.message }); queue.close(); });
  ws.on("close", () => queue.close());

  try {
    for await (const event of queue.drain()) {
      if (signal?.aborted) return;
      yield event;
    }
  } finally {
    if (idle) clearTimeout(idle);
    signal?.removeEventListener("abort", onAbort);
    ws.removeAllListeners("message");
    ws.on("error", () => {});
    if (ws.readyState === WebSocket.CONNECTING) ws.terminate();
    else if (ws.readyState === WebSocket.OPEN) ws.close();
  }
}

/** One REST call per text part; returns raw PCM16. */
export async function synthesizeSarvamRest(
  text: string,
  options: SarvamTtsOptions,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for (const part of splitSarvamText(text)) {
    const res = await fetchImpl(SARVAM_TTS_REST_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "api-subscription-key": options.apiKey },
      body: JSON.stringify({
        text: part,
        model: options.model?.trim() || SARVAM_TTS_DEFAULT_MODEL,
        ...ttsConfig(options),
      }),
      signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(redact(`Sarvam TTS HTTP ${res.status}: ${body.slice(0, 200)}`, options.apiKey));
    }
    const data = (await res.json()) as { audios?: string[] };
    for (const b64 of data.audios ?? []) chunks.push(stripWavHeader(Buffer.from(b64, "base64")));
  }
  return Buffer.concat(chunks);
}

/**
 * Same event contract as volcengine-tts `synthesizeSpeech`: audio chunks, then
 * sentence_end with the full text, then done (or error).
 */
export async function* synthesizeSarvamSpeech(
  text: string,
  options: SarvamTtsOptions,
  signal?: AbortSignal,
  deps: { socketFactory?: SocketFactory; fetchImpl?: typeof fetch } = {},
): AsyncGenerator<TtsChunkEvent> {
  if (!text.trim() || signal?.aborted) {
    yield { type: "done" };
    return;
  }
  yield { type: "sentence_start", text };
  const align = createPcm16Aligner();
  let sentAudio = false;
  let streamError: string | null = null;
  let finished = false;

  for await (const event of streamOverWebSocket(text, options, signal, deps.socketFactory ?? createSocket)) {
    if (event.kind === "audio") {
      const pcm = align(stripWavHeader(event.audio));
      if (pcm.length) {
        sentAudio = true;
        yield { type: "audio", audio: pcm };
      }
    } else if (event.kind === "done") {
      finished = true;
    } else {
      streamError = redact(event.message, options.apiKey);
    }
  }
  if (signal?.aborted) return;

  if (!finished && !sentAudio) {
    // The stream never produced audio: try the REST API once.
    try {
      const pcm = await synthesizeSarvamRest(text, options, signal, deps.fetchImpl);
      if (signal?.aborted) return;
      const CHUNK = 9600; // 200ms at 24 kHz
      for (let i = 0; i < pcm.length; i += CHUNK) yield { type: "audio", audio: pcm.subarray(i, i + CHUNK) };
      finished = pcm.length > 0;
      if (!finished) streamError = "Sarvam TTS returned no audio";
    } catch (err) {
      if (signal?.aborted) return;
      const restMessage = redact(err instanceof Error ? err.message : String(err), options.apiKey);
      streamError = streamError ? `${streamError}; REST fallback: ${restMessage}` : restMessage;
    }
  } else if (!finished && sentAudio && !streamError) {
    // The socket closed after audio without a completion event; treat as done.
    finished = true;
  }

  if (finished) {
    yield { type: "sentence_end", text };
    yield { type: "done" };
  } else {
    yield { type: "error", error: streamError || "Sarvam TTS failed" };
  }
}
