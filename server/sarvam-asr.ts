/**
 * Sarvam AI realtime speech-to-text (wss://api.sarvam.ai/speech-to-text-realtime/ws),
 * normalized to the relay's cumulative ASR packets like the Qwen adapter.
 * Docs: https://docs.sarvam.ai/api-reference/speech-to-text/transcribe/realtime/ws
 */
import type { AsrResponse, AsrUtterance } from "./volcengine-asr";

export const SARVAM_ASR_BASE_URL = "wss://api.sarvam.ai/speech-to-text-realtime/ws";
export const SARVAM_ASR_DEFAULT_MODEL = "saaras:v4";

/** Interview language → Sarvam language_code. Anything unknown is auto-detected. */
export function resolveSarvamLanguageCode(language?: string): string {
  const value = language?.trim().toLowerCase() || "";
  if (value === "hi" || value.startsWith("hi-") || value.includes("hindi") || value.includes("हिन्दी") || value.includes("हिंदी")) {
    return "hi-IN";
  }
  if (value === "en" || value.startsWith("en-") || value.startsWith("english")) return "en-IN";
  // Sarvam also accepts other Indian languages directly (ta-IN, te-IN, …).
  if (/^[a-z]{2,3}-in$/.test(value)) return `${value.slice(0, -3)}-IN`;
  return "auto";
}

/**
 * Hindi interviews use "codemix" so English technical terms (database, API…)
 * stay in Latin script inside Devanagari text, which the interviewer LLM reads best.
 */
export function resolveSarvamAsrMode(language?: string, override?: string): string {
  const explicit = override?.trim();
  if (explicit) return explicit;
  return resolveSarvamLanguageCode(language) === "hi-IN" ? "codemix" : "transcribe";
}

export interface SarvamAsrUrlOptions {
  language?: string;
  model?: string;
  mode?: string;
  /** Silence before Sarvam ends an utterance; the relay's end window. */
  silenceMs?: number;
  /** VAD threshold 0..1 (Sarvam default 0.3). */
  threshold?: number;
}

export function buildSarvamAsrUrl(options: SarvamAsrUrlOptions = {}): string {
  const url = new URL(SARVAM_ASR_BASE_URL);
  const params = url.searchParams;
  params.set("language_code", resolveSarvamLanguageCode(options.language));
  params.set("model", options.model?.trim() || SARVAM_ASR_DEFAULT_MODEL);
  params.set("mode", resolveSarvamAsrMode(options.language, options.mode));
  params.set("endpointing", "vad");
  params.set("encoding", "linear16");
  params.set("sample_rate", "16000");
  if (options.silenceMs != null && Number.isFinite(options.silenceMs)) {
    params.set("silence_duration_ms", String(Math.round(Math.max(200, Math.min(6000, options.silenceMs)))));
  }
  if (options.threshold != null && Number.isFinite(options.threshold) && options.threshold > 0 && options.threshold < 1) {
    params.set("threshold", String(options.threshold));
  }
  return url.toString();
}

export function buildSarvamAudioInput(audio: Buffer) {
  return { event: "audio_input", audio: audio.toString("base64") };
}

export function buildSarvamEnd() {
  return { event: "end" };
}

export interface SarvamAsrState {
  /** Keyed by utterance_idx; Map keeps insertion (speaking) order. */
  utterances: Map<number, AsrUtterance>;
}

export function createSarvamAsrState(): SarvamAsrState {
  return { utterances: new Map() };
}

export interface SarvamAsrEvent {
  event?: string;
  utterance_idx?: number;
  text?: string;
  code?: string;
  message?: string;
  is_fatal?: boolean;
}

export function parseSarvamAsrResponse(state: SarvamAsrState, event: SarvamAsrEvent): AsrResponse | null {
  if (event.event === "error") {
    // Non-fatal errors (e.g. invalid_config, chunk_too_large) leave the session usable.
    if (event.is_fatal === false) return null;
    return {
      messageType: 15,
      errorCode: -1,
      errorMessage: event.message || event.code || "Sarvam ASR failed",
    };
  }
  const idx = typeof event.utterance_idx === "number" ? event.utterance_idx : undefined;
  if (event.event === "vad.speech_start") {
    if (idx != null && !state.utterances.has(idx)) state.utterances.set(idx, { text: "", definite: false });
    // No transcript yet, but the relay must know the speaker resumed so it does not
    // answer a pending turn mid-sentence.
    return { messageType: 0, speechEvent: { type: "start", utteranceIdx: idx } };
  }
  if (event.event === "vad.speech_end") {
    return { messageType: 0, speechEvent: { type: "end", utteranceIdx: idx } };
  }
  const final = event.event === "transcript.final";
  const partial = event.event === "transcript.partial";
  if (!final && !partial) return null;
  if (idx == null) throw new Error("Sarvam ASR transcript is missing utterance_idx");

  const previous = state.utterances.get(idx);
  // A late partial must never reopen an utterance that is already final.
  if (previous?.definite && partial) return null;
  state.utterances.set(idx, { text: (event.text || "").trim(), definite: final });
  const utterances = [...state.utterances.values()].map((u) => ({ ...u }));
  return {
    messageType: 9,
    text: utterances.map((u) => u.text).filter(Boolean).join(" "),
    utterances,
    ...(final ? { speechEvent: { type: "final" as const, utteranceIdx: idx } } : {}),
  };
}
