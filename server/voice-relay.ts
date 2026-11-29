/**
 * WebSocket relay server using separate ASR 2.0 + TTS 2.0 services.
 *
 * Browser ←→ this relay ←→ Seed / Qwen realtime ASR (speech recognition)
 *                         ←→ Volcengine TTS 2.0 (speech synthesis)
 *                         ←→ Gemini / Kimi / MiniMax LLM (response generation)
 *
 * Architecture (Phase 2 — cost-optimized):
 *   - ASR via Volcengine BigModel streaming ASR (volcengine-asr.ts)
 *   - TTS via Volcengine SeedTTS 2.0 HTTP streaming (volcengine-tts.ts)
 *   - Chat intelligence via external LLM (unchanged from Phase 1)
 *
 * Key features:
 * - Per-question interview flow with LLM-powered context summarization
 * - Transition triggers from both user (button/voice) and agent (keyword detection)
 * - Barge-in / interruption: ASR activity cancels in-flight TTS
 * - Accumulated context passed between questions
 *
 * Usage:  npx tsx server/voice-relay.ts
 */
import { randomUUID } from "crypto";
import { config } from "dotenv";
import { WebSocket, WebSocketServer } from "ws";
import { maxFollowUpsForDepth } from "../src/lib/follow-up-depth";
import { bt } from "../src/lib/i18n";
import { createLogger } from "../src/lib/logger";
import { RELAY_MAX_PAYLOAD_BYTES, assertRelayAuthConfigured, authorizeRelayInit, checkRelayTicket, isAllowedOrigin } from "./relay-auth";
import { callRelayLLM, logRelayLlmStartup } from "./relay-llm";
import {
    activeSpeechHoldAction,
    asrCoalesceTargetMs,
    asrFinalCoalesceClass,
    asrPendingFinalDelayMs,
    classifyAsrTurnTail,
    createProviderSpeechState,
    noteProviderSpeechEvent,
    providerSpeechHolding,
    collapseInternalAsrRepetitions,
    combineAsrSessionText,
    countFollowUpsSpent,
    createAsrSessionState,
    deriveAsrSessionUpdate,
    finalizeTurnBudgetResponse,
    hasAnsweredCurrentQuestion,
    isAsrRollingRevision,
    isConfirmedBargeIn,
    isUserEndRequest,
    isUserSkipRequest,
    markAsrSessionCommitted,
    mergeAsrSegments,
    playbackAckFallbackMs,
    questionAwaitingSummary,
    resetAsrSessionState,
    responseInvitesUserReply,
    shouldHoldBargeInInterimForFinal,
    shouldSuppressAnsweredAsrFinal,
    shouldSuppressRecentAsrFinal,
    trimCrossTurnOverlap,
    type RecentAsrFinal,
} from "./voice-relay-helpers";
import { PROMPTS, SPOKEN } from "./voice-relay-prompts";
import {
    resolveBigModelAsrLanguage,
    type AsrResponse,
    type BigModelAsrConfig,
} from "./volcengine-asr";
import { asrApiKeyEnvName, connectStreamingAsr, resolveAsrProvider, type StreamingAsrConnection } from "./streaming-asr";
import { QWEN_ASR_MODEL } from "./qwen-asr";
import { QWEN_AUDIO_ASR_MODEL } from "./qwen-audio-asr";
import { isQwenBargeInCandidate, resolveQwenNoiseThreshold } from "./qwen-asr-controls";
import {
    resolveTtsAuthConfig,
    resolveTtsSpeechRate,
    synthesizeSpeech,
    type TtsAuthConfig,
    type TtsSynthesisOptions,
} from "./volcengine-tts";
import { resolveSarvamPace, synthesizeSarvamSpeech, type SarvamTtsOptions } from "./sarvam-tts";
import { SARVAM_ASR_DEFAULT_MODEL } from "./sarvam-asr";
import { HINDI_RESPONSE_RULE, isHindiLanguage } from "../src/lib/i18n";

const log = createLogger("voice-relay");

const explicitEnvFile = process.env.AURAL_ENV_FILE;
config({ path: explicitEnvFile || ".env.local", override: true });
if (!explicitEnvFile) config({ path: ".env" });

// AbortController.abort() in Node.js can cause unhandled rejections from
// fetch internals — these are expected during TTS barge-in cancellation.
process.on("unhandledRejection", (reason) => {
  if (reason instanceof DOMException && reason.name === "AbortError") return;
  log.error("Unhandled rejection:", reason);
});

// ── Configuration ───────────────────────────────────────────────────

// PORT is what hosts such as Railway, Render and Fly.io assign.
const RELAY_PORT = Number(process.env.VOICE_RELAY_PORT || process.env.PORT) || 8766;

const ASR_PROVIDER = resolveAsrProvider(process.env.VOICE_ASR_PROVIDER);
const QWEN_ASR_API_KEY = process.env.QWEN_ASR_API_KEY || "";
const SARVAM_API_KEY = process.env.SARVAM_API_KEY?.trim() || "";
const SARVAM_ASR_MODEL = process.env.SARVAM_ASR_MODEL?.trim() || SARVAM_ASR_DEFAULT_MODEL;
const SARVAM_ASR_MODE = process.env.SARVAM_ASR_MODE?.trim() || undefined;
/** For Sarvam this is its VAD threshold (0..1, default 0.3). */
const QWEN_ASR_NOISE_THRESHOLD = ASR_PROVIDER === "seed" ? undefined
  : ASR_PROVIDER === "sarvam" ? resolveQwenNoiseThreshold(process.env.SARVAM_ASR_VAD_THRESHOLD, 0.3)
    : resolveQwenNoiseThreshold(process.env.QWEN_ASR_NOISE_THRESHOLD, ASR_PROVIDER === "qwen" ? 0.3 : 0.1);
// Qwen packets describe the entire current turn, including revisions and retractions.
const ASR_TRANSCRIPT_METADATA = ASR_PROVIDER === "seed" ? {} : { transcriptMode: "replace" };

// Seed remains the default; Qwen is opt-in via server-only environment configuration.
const ASR_APP_ID = process.env.DOUBAO_APP_ID || process.env.DOUBAO_APP_KEY || "";
const ASR_ACCESS_TOKEN = process.env.DOUBAO_ACCESS_TOKEN || "";
/** BigModel streaming ASR only accepts X-Api-Key auth; App ID + Access Token returns HTTP 400. */
const ASR_API_KEY = process.env.DOUBAO_API_KEY || "";
const ASR_RESOURCE_ID = process.env.DOUBAO_ASR_RESOURCE_ID || "volc.seedasr.sauc.duration";

/** Volc BigModel endpointing / speech timing bounds (ms). Docs: min 200ms for end window. */
const ASR_ENDPOINT_MIN_MS = 200;
/**
 * Silence before the provider endpoints a segment, at the docs' recommended default. Endpointing
 * early is cheap now that a resumed segment merges back into the same turn, and it is the largest
 * single contributor to turn-taking latency. Override: DOUBAO_ASR_END_WINDOW_MS.
 */
const ASR_END_WINDOW_DEFAULT_MS = 800;
const ASR_END_WINDOW_MAX_MS = 6_000;
const ASR_FORCE_SPEECH_DEFAULT_MS = 1000;
const ASR_FORCE_SPEECH_MAX_MS = 60_000;

/**
 * Volc BigModel: silence longer than end_window_size (ms) forces definite=true and ends the turn.
 * Override: DOUBAO_ASR_END_WINDOW_MS
 */
/**
 * Turn-taking timings can be set with provider-neutral VOICE_ASR_* names (used by the
 * Sarvam relay in deploy/oracle) or the older DOUBAO_ASR_* names.
 */
function asrTimingEnv(name: string): number {
  return Number(process.env[`VOICE_ASR_${name}`] || process.env[`DOUBAO_ASR_${name}`]);
}
const ASR_END_WINDOW_MS = Math.max(
  ASR_ENDPOINT_MIN_MS,
  Math.min(
    ASR_END_WINDOW_MAX_MS,
    asrTimingEnv("END_WINDOW_MS") || ASR_END_WINDOW_DEFAULT_MS,
  ),
);
/**
 * Volc BigModel force_to_speech_time (ms) is a floor, not a cap: a segment shorter than this is
 * never endpointed, so it stops half-second blips from becoming their own turns. Docs recommend
 * 1000 and require at least 1. Override: DOUBAO_ASR_FORCE_SPEECH_MS
 */
const parsedForceSpeechMs = Number(process.env.DOUBAO_ASR_FORCE_SPEECH_MS);
const ASR_FORCE_SPEECH_MS = Number.isFinite(parsedForceSpeechMs)
  ? Math.max(0, Math.min(ASR_FORCE_SPEECH_MAX_MS, parsedForceSpeechMs))
  : ASR_FORCE_SPEECH_DEFAULT_MS;
const MIC_TEST_ASR_END_WINDOW_MS = Math.min(800, ASR_END_WINDOW_MS);
const MIC_TEST_ASR_IDLE_KEEPALIVE_MS = 1_000;
/** Roughly 10s of 200ms uplink frames held while ASR is still becoming ready. */
const ASR_MAX_PENDING_CHUNKS = 50;
/**
 * Hold after a definite segment before committing the turn, so a short pause mid-answer can still
 * merge into the same utterance. Authoritative session reassembly means a resumed segment rejoins
 * the turn intact, so this only needs to cover the gap where someone draws breath mid-sentence.
 */
const ASR_FINAL_COALESCE_MS = Math.max(
  0,
  Math.min(
    5_000,
    asrTimingEnv("FINAL_COALESCE_MS") || 1_500,
  ),
);
/**
 * Long answers get a wider window than the normal path: people draw breath and think mid-sentence
 * more often the longer they talk, and committing during one of those pauses cuts the answer in
 * half. With end_window_size this tolerates a ~3.8s pause before the turn is handed to the LLM.
 */
const ASR_LONG_FINAL_COALESCE_MS = Math.max(
  ASR_FINAL_COALESCE_MS,
  Math.min(
    8_000,
    asrTimingEnv("LONG_FINAL_COALESCE_MS") || 3_000,
  ),
);
const ASR_SHORT_FINAL_COALESCE_MS = Math.max(
  0,
  Math.min(
    ASR_FINAL_COALESCE_MS,
    Number(process.env.DOUBAO_ASR_SHORT_FINAL_COALESCE_MS) || 300,
  ),
);
const ASR_ACTIVE_SPEECH_HOLD_MS = Math.max(
  0,
  Math.min(
    3_000,
    Number(process.env.DOUBAO_ASR_ACTIVE_SPEECH_HOLD_MS) || 600,
  ),
);
const ASR_PENDING_FINAL_QUIET_MS = Math.max(
  ASR_ACTIVE_SPEECH_HOLD_MS,
  Math.min(
    4_000,
    Number(process.env.DOUBAO_ASR_PENDING_FINAL_QUIET_MS) || 800,
  ),
);
/**
 * Backstop for the failure mode where the provider never reports `definite` at all: how long an
 * interim may sit unchanged, with a quiet microphone, before the relay endpoints the turn itself.
 * Deliberately several times end_window_size — normal endpointing arrives ~800ms after speech
 * stops, so this should only ever fire when that is broken. Tightening it turns the backstop into
 * a competing endpointer that splits answers at ordinary mid-sentence pauses.
 */
const ASR_INTERIM_STALL_COMMIT_MS = Math.max(
  0,
  Math.min(
    20_000,
    Number(process.env.DOUBAO_ASR_INTERIM_STALL_COMMIT_MS) || 4_000,
  ),
);
const ASR_MAX_ACTIVE_SPEECH_HOLD_MS = Math.max(
  0,
  Math.min(
    120_000,
    Number(process.env.DOUBAO_ASR_MAX_ACTIVE_SPEECH_HOLD_MS) || 60_000,
  ),
);
/**
 * After the provider reports the speaker stopped (`vad.speech_end`), how long to keep a
 * pending turn open for that speech's final transcript before answering anyway.
 */
const PROVIDER_SPEECH_FINAL_GRACE_MS = 2_500;
/** Longest a provider `speech_start` alone may hold a turn when no end or final arrives. */
const PROVIDER_SPEECH_MAX_HOLD_MS = 30_000;
const ASR_AUDIO_ACTIVITY_RMS_THRESHOLD = Math.max(
  0,
  Math.min(
    1,
    Number(process.env.DOUBAO_ASR_AUDIO_ACTIVITY_RMS_THRESHOLD) || 0.018,
  ),
);
const ASR_SESSION_MAX_CONTINUOUS_SPEECH_MS = Math.max(
  10_000,
  Math.min(
    120_000,
    Number(process.env.DOUBAO_ASR_SESSION_MAX_CONTINUOUS_SPEECH_MS) || 30_000,
  ),
);
const ASR_STUCK_TEXT_ROTATE_MS = Math.max(
  3_000,
  Math.min(
    15_000,
    Number(process.env.DOUBAO_ASR_STUCK_TEXT_ROTATE_MS) || 5_000,
  ),
);
/**
 * Sarvam (and other non-Seed providers) punctuate every final and endpoint on short VAD silences,
 * so a thinking pause mid-answer arrives as a "finished" sentence. These windows are measured from
 * the last transcript change and replace the Seed coalesce timings for non-Seed providers; the
 * turn tail (see classifyAsrTurnTail) picks which one applies.
 */
function envMs(name: string, fallback: number, min: number, max: number, alias?: string): number {
  const raw = Number(process.env[name] || (alias ? process.env[alias] : undefined));
  const value = Number.isFinite(raw) && raw > 0 ? raw : fallback;
  return Math.max(min, Math.min(max, value));
}
/** Sarvam VAD silence_duration_ms for interviews (mic test keeps MIC_TEST_ASR_END_WINDOW_MS). */
const SARVAM_ASR_SILENCE_MS = envMs("SARVAM_ASR_SILENCE_MS", 800, 600, 3_000, "VOICE_ASR_END_WINDOW_MS");
const SARVAM_FINAL_COALESCE_MS = envMs("SARVAM_FINAL_COALESCE_MS", 2_000, 0, 8_000, "VOICE_ASR_FINAL_COALESCE_MS");
const SARVAM_LONG_FINAL_COALESCE_MS = envMs("SARVAM_LONG_FINAL_COALESCE_MS", 2_500, SARVAM_FINAL_COALESCE_MS, 8_000, "VOICE_ASR_LONG_FINAL_COALESCE_MS");
const SARVAM_ACK_FINAL_COALESCE_MS = envMs("SARVAM_ACK_FINAL_COALESCE_MS", 1_000, 0, SARVAM_FINAL_COALESCE_MS);
const SARVAM_INCOMPLETE_FINAL_COALESCE_MS = envMs("SARVAM_INCOMPLETE_FINAL_COALESCE_MS", 4_500, SARVAM_FINAL_COALESCE_MS, 8_000);
/** A filler-only final ("Umm.") never becomes a turn; it is re-armed up to this long, then dropped. */
const NON_SEED_FILLER_ONLY_MAX_HOLD_MS = 7_000;
/**
 * One-shot pause of a pending final's commit timer after the provider reports speech start
 * without a new final (once per final). Sarvam's VAD also fires on coughs and breaths, so it is
 * short. The overall wait is still bounded by the provider-speech flush guard
 * (PROVIDER_SPEECH_FINAL_GRACE_MS after speech end, PROVIDER_SPEECH_MAX_HOLD_MS without one).
 */
const NON_SEED_SPEECH_START_MAX_HOLD_MS = envMs("SARVAM_SPEECH_START_MAX_HOLD_MS", 2_500, 500, 8_000);
/** Silence after an unfinished thought (model answered [WAIT]) before one gentle prompt. */
const NON_SEED_WAIT_NUDGE_MS = envMs("SARVAM_WAIT_NUDGE_MS", 8_000, 500, 30_000);
/** After [WAIT], nudge anyway once this long has passed, even if the microphone still hears noise. */
const NON_SEED_WAIT_NUDGE_MAX_MS = Math.max(NON_SEED_WAIT_NUDGE_MS, 16_000);
/** Extra hold, beyond the incomplete window, for a short unfinished pending text while the mic is active. */
const NON_SEED_SHORT_ACTIVE_HOLD_MS = 3_000;
/**
 * A barge-in this early in playback retracts the turn the reply answered (the reply most likely
 * answered a fragment). Later barge-ins keep the reply in history as before.
 */
const NON_SEED_EARLY_BARGE_IN_MS = envMs("SARVAM_EARLY_BARGE_IN_MS", 3_000, 0, 10_000);
/** Keep-alive silence is skipped while real microphone audio has been forwarded this recently. */
const KEEPALIVE_SKIP_AFTER_AUDIO_MS = 3_000;
/**
 * Non-Seed backstops must never undercut the coalesce windows above: the interim-stall timer only
 * starts a window, and the stuck-text rotation must not fire inside an ordinary thinking pause.
 */
const NON_SEED_INTERIM_STALL_COMMIT_MS = ASR_INTERIM_STALL_COMMIT_MS <= 0 ? 0
  : Math.max(ASR_INTERIM_STALL_COMMIT_MS, SARVAM_INCOMPLETE_FINAL_COALESCE_MS + 1_000);
const NON_SEED_STUCK_TEXT_ROTATE_MS = Math.max(ASR_STUCK_TEXT_ROTATE_MS, SARVAM_INCOMPLETE_FINAL_COALESCE_MS + 1_500);
/** With no max-hold valve for non-Seed providers, stop holding unchanged text this long (noisy rooms). */
const NON_SEED_ACTIVE_SPEECH_RELEASE_MS = Math.max(12_000, NON_SEED_STUCK_TEXT_ROTATE_MS * 2);
const EFFECTIVE_INTERIM_STALL_COMMIT_MS = ASR_PROVIDER === "seed" ? ASR_INTERIM_STALL_COMMIT_MS : NON_SEED_INTERIM_STALL_COMMIT_MS;
const EFFECTIVE_STUCK_TEXT_ROTATE_MS = ASR_PROVIDER === "seed" ? ASR_STUCK_TEXT_ROTATE_MS : NON_SEED_STUCK_TEXT_ROTATE_MS;
const ASR_RECENT_FINAL_REPLAY_TTL_MS = 90_000;
const ASR_RECENT_FINAL_REPLAY_MIN_UNITS = 8;

/**
 * Volc split-noise finals often arrive soon after the assistant line is committed; after this much
 * wall time since that line, treat the user final as a real reply (no phrase-shape / keyword rules).
 */
const SPLIT_NOISE_MIN_PAUSE_AFTER_ASSISTANT_MS = 5500;

// TTS config
const TTS_APP_ID = process.env.DOUBAO_APP_ID || "";
const TTS_ACCESS_TOKEN = process.env.DOUBAO_ACCESS_TOKEN || "";
const TTS_API_KEY = process.env.DOUBAO_API_KEY || "";
const TTS_RESOURCE_ID = process.env.DOUBAO_TTS_RESOURCE_ID || "seed-tts-2.0";
const TTS_VOICE_ZH = process.env.DOUBAO_VOICE_ZH || "";
const TTS_VOICE_EN = process.env.DOUBAO_VOICE_EN || "";
const TTS_SPEECH_RATE = resolveTtsSpeechRate();
/**
 * "volc" (Doubao, Chinese/English voices) or "sarvam" (Bulbul, Indian English
 * and Indian languages). Defaults to Sarvam when only a Sarvam key is set.
 */
const TTS_PROVIDER = (process.env.VOICE_TTS_PROVIDER?.trim().toLowerCase()
  || (SARVAM_API_KEY && !(TTS_APP_ID && TTS_ACCESS_TOKEN) ? "sarvam" : "volc")) as "volc" | "sarvam";
if (TTS_PROVIDER !== "volc" && TTS_PROVIDER !== "sarvam") {
  throw new Error("VOICE_TTS_PROVIDER must be volc or sarvam");
}

function getSarvamTtsOptions(language?: string): SarvamTtsOptions {
  return {
    apiKey: SARVAM_API_KEY,
    language,
    speaker: process.env.SARVAM_TTS_SPEAKER?.trim() || undefined,
    model: process.env.SARVAM_TTS_MODEL?.trim() || undefined,
    pace: resolveSarvamPace(process.env.SARVAM_TTS_PACE),
    sampleRate: 24000,
  };
}

function getTtsAuth(): TtsAuthConfig {
  return resolveTtsAuthConfig({
    appId: TTS_APP_ID,
    accessToken: TTS_ACCESS_TOKEN,
    apiKey: TTS_API_KEY,
    resourceId: TTS_RESOURCE_ID,
  });
}

function getTtsOptions(language?: string): TtsSynthesisOptions {
  const isZh = language?.toLowerCase().startsWith("zh");
  const defaultVoice = isZh
    ? "zh_female_shuangkuaisisi_uranus_bigtts"
    : "en_female_dacey_uranus_bigtts";
  const voiceType = (isZh ? TTS_VOICE_ZH : TTS_VOICE_EN) || defaultVoice;
  return {
    speaker: voiceType,
    format: "pcm",
    sampleRate: 24000,
    ...(TTS_SPEECH_RATE != null ? { speechRate: TTS_SPEECH_RATE } : {}),
  };
}

const ASR_PROVIDER_API_KEY = ASR_PROVIDER === "sarvam" ? SARVAM_API_KEY
  : ASR_PROVIDER !== "seed" ? QWEN_ASR_API_KEY : ASR_API_KEY;
if (!ASR_PROVIDER_API_KEY) {
  log.error(`Missing ${asrApiKeyEnvName(ASR_PROVIDER)} (required for selected ASR provider)`);
  process.exit(1);
}
if (TTS_PROVIDER === "sarvam" ? !SARVAM_API_KEY : !TTS_APP_ID || !TTS_ACCESS_TOKEN) {
  log.error(TTS_PROVIDER === "sarvam"
    ? "Missing SARVAM_API_KEY (required for Sarvam TTS)"
    : "Missing DOUBAO_APP_ID or DOUBAO_ACCESS_TOKEN in .env.local (required for TTS)");
  process.exit(1);
}

// ── Interview context type ──────────────────────────────────────────

interface InterviewContext {
  title: string;
  objective?: string | null;
  aiName: string;
  aiTone: string;
  language: string;
  followUpDepth: string;
  startQuestionIndex?: number;
  questions: Array<{
    text: string;
    type: string;
    description?: string | null;
    options?: { options: string[]; allowMultiple?: boolean } | null;
    order: number;
  }>;
}

interface TranscriptEntry {
  role: "user" | "assistant";
  text: string;
}

function normalizeUtteranceForEcho(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

/** Volc often picks up played TTS; avoid treating that as a user line on suppression flush. */
function looksLikeAssistantPlaybackEcho(userText: string, transcript: TranscriptEntry[]): boolean {
  const u = normalizeUtteranceForEcho(userText);
  if (u.length < 10) return false;
  for (let i = transcript.length - 1; i >= Math.max(0, transcript.length - 4); i--) {
    const e = transcript[i];
    if (e?.role !== "assistant" || !e.text) continue;
    const a = normalizeUtteranceForEcho(e.text);
    if (!a) continue;
    if (a.includes(u)) return true;
    if (u.length >= 28 && u.includes(a.slice(0, Math.min(36, a.length)))) return true;
  }
  return false;
}

interface AgentContext {
  memory: string;
  codeContent?: string;
  codeLanguage?: string;
  whiteboardDescription?: string;
  whiteboardLoading?: boolean;
  correctionGuard?: string;
  antiRepetition?: string;
}

// ── Vision LLM for whiteboard description ────────────────────────────

const VISION_LLM_API_KEY = process.env.KIMI_API_KEY || "";
const VISION_LLM_BASE_URL = process.env.KIMI_BASE_URL || "https://api.moonshot.cn/v1";
const VISION_LLM_MODEL = process.env.VISION_LLM_MODEL || "kimi-k2.5";
/** Used when the primary model returns empty text after parsing (vision-specific, shorter path to answer). */
const VISION_LLM_RETRY_MODEL = process.env.VISION_LLM_RETRY_MODEL || "moonshot-v1-8k-vision-preview";
const VISION_LLM_MAX_TOKENS = 1024;
const WHITEBOARD_SNAPSHOT_REQUEST_TIMEOUT_MS = 2500;
const WHITEBOARD_VISION_INLINE_TIMEOUT_MS = 1200;
const WHITEBOARD_VISION_FOLLOW_UP_MAX_WAIT_MS = 20_000;

/** Kimi API rejects custom temperature for these models — omit the field (see kimi.ts / vision-compare). */
const VISION_MODELS_OMIT_TEMPERATURE = new Set(["kimi-k2.5"]);

/**
 * Strip Kimi-style redacted reasoning blocks (see scripts/vision-compare stripThinking).
 * Low max_tokens can leave the whole completion inside one — second replace clears that tail.
 */
function stripVisionReasoning(text: string): string {
  let result = text.replace(/<think>[\s\S]*?<\/think>\s*/gi, "").trim();
  result = result.replace(/<think>[\s\S]*/gi, "").trim();
  return result;
}

function normalizeChatMessageContent(content: unknown): string {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const part of content) {
    if (typeof part === "string") {
      parts.push(part);
      continue;
    }
    if (part && typeof part === "object" && "type" in part) {
      const p = part as { type?: string; text?: string };
      if (p.type === "text" && typeof p.text === "string") parts.push(p.text);
    }
  }
  return parts.join("");
}

async function callWhiteboardVisionApi(
  imageDataUrl: string,
  userPrompt: string,
  model: string,
): Promise<{ text: string; finishReason?: string }> {
  const omitTemp = VISION_MODELS_OMIT_TEMPERATURE.has(model);
  const body: Record<string, unknown> = {
    model,
    messages: [
      {
        role: "user",
        content: [
          { type: "image_url", image_url: { url: imageDataUrl } },
          { type: "text", text: userPrompt },
        ],
      },
    ],
    max_tokens: VISION_LLM_MAX_TOKENS,
  };
  if (!omitTemp) {
    body.temperature = 0.2;
  }

  const res = await fetch(`${VISION_LLM_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${VISION_LLM_API_KEY}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    log.error(`Vision LLM error (${model}): ${res.status} — ${errBody.slice(0, 200)}`);
    return { text: "" };
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: unknown }; finish_reason?: string }>;
  };
  const choice = data?.choices?.[0];
  const raw = normalizeChatMessageContent(choice?.message?.content);
  const text = stripVisionReasoning(raw).trim();
  return { text, finishReason: choice?.finish_reason };
}

async function describeWhiteboard(imageDataUrl: string, isZh: boolean): Promise<string> {
  if (!VISION_LLM_API_KEY || !imageDataUrl) return "";

  const userPrompt = isZh
    ? "用1-2句话描述这个白板上画了什么。重点说明结构、组件和它们之间的关系。只输出描述本体，不要输出思考过程。"
    : "Describe what is drawn on this whiteboard in 1-2 sentences. Focus on the structure, components, and relationships shown. Output only the description itself, no reasoning or preamble.";

  const startMs = Date.now();
  try {
    let { text, finishReason } = await callWhiteboardVisionApi(
      imageDataUrl,
      userPrompt,
      VISION_LLM_MODEL,
    );

    if (
      !text &&
      VISION_LLM_RETRY_MODEL &&
      VISION_LLM_RETRY_MODEL !== VISION_LLM_MODEL
    ) {
      log.warn(
        `Vision LLM (${VISION_LLM_MODEL}) returned empty${finishReason ? ` (finish=${finishReason})` : ""} — retrying with ${VISION_LLM_RETRY_MODEL}`,
      );
      ({ text, finishReason } = await callWhiteboardVisionApi(
        imageDataUrl,
        userPrompt,
        VISION_LLM_RETRY_MODEL,
      ));
    }

    const elapsed = Date.now() - startMs;
    if (!text) {
      log.warn(
        `Vision LLM returned empty (${elapsed}ms)${finishReason ? ` finish=${finishReason}` : ""}`,
      );
      return "";
    }

    log.info(
      `Vision LLM (${elapsed}ms): "${text.length > 80 ? `${text.slice(0, 80)}…` : text}"`,
    );
    return text;
  } catch (err) {
    log.error("Vision LLM failed:", err);
    return "";
  }
}

// ── Correction detection ─────────────────────────────────────────────

const CORRECTION_PATTERNS_ZH = [
  /请重新/i, /请选择/i, /只能选一个/i, /请再想想/i,
  /需要选择/i, /请再考虑/i, /选择一个/i, /不太对/i,
];
const CORRECTION_PATTERNS_EN = [
  /please reconsider/i, /choose only one/i, /pick (?:only )?one/i,
  /need to (?:select|choose|pick)/i, /try again/i, /that'?s not quite/i,
  /please select/i, /must pick/i, /can only choose one/i,
];

function isCorrection(text: string, isZh: boolean): boolean {
  const patterns = isZh ? CORRECTION_PATTERNS_ZH : CORRECTION_PATTERNS_EN;
  return patterns.some((p) => p.test(text));
}

// ── Repetition detection ─────────────────────────────────────────────

function normalizeForComparison(s: string): string {
  return s.toLowerCase().replace(/[^\w\u4e00-\u9fff]/g, "");
}

function isSimilarResponse(a: string, b: string): boolean {
  const na = normalizeForComparison(a);
  const nb = normalizeForComparison(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const shorter = na.length < nb.length ? na : nb;
  const longer = na.length < nb.length ? nb : na;
  return longer.includes(shorter) || shorter.length / longer.length > 0.8;
}

// ── Transition detection ────────────────────────────────────────────

const FAST_NEXT_PATTERNS = [
  /^(?:下一个问题|下一题|跳过|next\s*question|skip)\.?$/i,
];

const FAST_PREV_PATTERNS = [
  /^(?:上一个问题|上一题|previous\s*question)\.?$/i,
];

const USER_PREV_PATTERNS = [
  /(?:go|move|get)\s+back\s+(?:to\s+)?(?:the\s+)?(?:previous|last|prior)/i,
  /(?:return|go)\s+to\s+(?:the\s+)?(?:previous|last|prior)\s+(?:question|one|problem)/i,
  /(?:can|could)\s+(?:we|you|i)\s+(?:go|move|get)\s+back/i,
  /(?:let'?s|please|i\s+(?:want|need)\s+to)\s+(?:go|move|get)\s+back/i,
  /(?:revisit|re-visit)\s+(?:the\s+)?(?:previous|last|prior)/i,
  /previous\s+question/i,
  /(?:回到|返回|回去)(?:上一(?:个问题|题)|之前(?:的问题|那题))/,
  /(?:我(?:想|要|需要)|请|可以)(?:回到|返回|回去)上一/,
];

const IMPLICIT_NEXT_PATTERNS = [
  /let'?s\s+(?:move|proceed|go)\s+(?:on|forward)\s+(?:to\s+)?(?:the\s+)?next/i,
  /(?:move|proceed|go)\s+to\s+the\s+next\s+question/i,
  /we(?:'ll|\s+will)\s+(?:move|proceed|go)\s+(?:on|to\s+the\s+next)/i,
  /我们(?:进入|开始|来看)下一(?:个问题|题)/,
  /(?:进入|开始)下一(?:个问题|题)/,
  /那我们(?:继续|进入)下一/,
];

function hasImplicitTransition(text: string): boolean {
  return IMPLICIT_NEXT_PATTERNS.some((p) => p.test(text));
}

const IMPLICIT_PREV_PATTERNS = [
  /(?:go|going)\s+back\s+to\s+(?:the\s+)?previous/i,
  /(?:return|returning)\s+to\s+(?:the\s+)?previous/i,
  /(?:revisit|re-visit)\s+(?:the\s+)?previous/i,
  /(?:let'?s|we(?:'ll|\s+can))\s+(?:go\s+back|return|revisit)/i,
  /(?:回到|返回|回去)(?:上一(?:个问题|题)|之前(?:的问题|那题))/,
  /我们(?:回到|返回)上一/,
];

function hasImplicitPrevTransition(text: string): boolean {
  return IMPLICIT_PREV_PATTERNS.some((p) => p.test(text));
}

function looksLikeQuestion(text: string): boolean {
  if (/[？?]/.test(text)) return true;
  if (/\b(?:could|can|would)\s+you\s+(?:share|explain|elaborate|describe|tell|walk|talk|give|provide)/i.test(text)) return true;
  if (/\bplease\s+(?:share|explain|elaborate|describe|tell|walk|talk|give|provide)/i.test(text)) return true;
  if (/\b(?:how|what|why|where|when)\s+(?:do|did|does|would|could|can|will|is|are|was|were)\s+(?:you|they|the|this|that|it)\b/i.test(text)) return true;
  if (/请.{0,4}(?:分享|描述|解释|说明|告诉|讲述?|谈谈?)/.test(text)) return true;
  if (/能否.{0,4}(?:分享|描述|解释|说明|告诉|讲述?|谈谈?)/.test(text)) return true;
  return false;
}

function replyKeepsConversationOpen(text: string, isZh: boolean): boolean {
  return looksLikeQuestion(text) || responseInvitesUserReply(text, isZh);
}

function isFastNextRequest(text: string): boolean {
  const t = text.trim();
  return FAST_NEXT_PATTERNS.some((p) => p.test(t));
}

function isFastPrevRequest(text: string): boolean {
  const t = text.trim();
  return FAST_PREV_PATTERNS.some((p) => p.test(t));
}

function isUserPrevRequest(text: string): boolean {
  return USER_PREV_PATTERNS.some((p) => p.test(text));
}

let lastContinuationFragmentLog: { text: string; at: number } | null = null;
function logContinuationFragmentIgnored(text: string): void {
  const t = text.trim();
  const now = Date.now();
  if (
    lastContinuationFragmentLog &&
    lastContinuationFragmentLog.text === t &&
    now - lastContinuationFragmentLog.at < 2_000
  ) {
    return;
  }
  lastContinuationFragmentLog = { text: t, at: now };
  log.info(
    `ASR split-noise: ignoring short follow-up final after long user turn: "${t.slice(0, 72)}..."`,
  );
}

/**
 * Volc often emits a second definite soon after the first — a tail fragment or noise — especially
 * after a short TTS segment. If the new final arrives soon after the latest *transcript* assistant
 * line, treat obvious mid-phrase tails as noise; after SPLIT_NOISE_MIN_PAUSE_AFTER_ASSISTANT_MS,
 * the same text is handled as a real user reply (pause-based, no keyword allowlist).
 */
function shouldIgnoreVolcContinuationFragment(
  text: string,
  transcript: TranscriptEntry[],
  lastAssistantMessageAtMs: number,
  isZhLocale: boolean,
): boolean {
  const t = text.trim();
  if (t.length < 2) return false;
  if (
    isUserEndRequest(t) ||
    isUserSkipRequest(t) ||
    isFastNextRequest(t) ||
    isFastPrevRequest(t) ||
    isUserPrevRequest(t)
  ) {
    return false;
  }

  const now = Date.now();
  if (lastAssistantMessageAtMs <= 0) return false;
  const pauseAfterAssistant = now - lastAssistantMessageAtMs;
  if (pauseAfterAssistant >= SPLIT_NOISE_MIN_PAUSE_AFTER_ASSISTANT_MS) return false;

  let lastUserIdx = -1;
  for (let i = transcript.length - 1; i >= 0; i--) {
    if (transcript[i].role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx < 0) return false;

  const lastUser = transcript[lastUserIdx].text.trim();
  const hadAssistantAfter = transcript
    .slice(lastUserIdx + 1)
    .some((e) => e.role === "assistant");
  if (!hadAssistantAfter) return false;

  if (isZhLocale) {
    const compactLast = lastUser.replace(/\s+/g, "");
    const compactT = t.replace(/\s+/g, "");
    if (compactLast.length < 40) return false;
    if (compactT.length < 8 || compactT.length > 36) return false;
  } else {
    if (lastUser.length < 70) return false;
    const wc = t.split(/\s+/).filter(Boolean).length;
    if (t.length > 52 || wc > 8) return false;

    const looksLikeMidPhraseTail =
      /^(?:and|or|but|if|for|to)\s+/i.test(t) ||
      /^(?:the|a|an)\s+\w+\s*\.?\s*$/i.test(t);

    if (!looksLikeMidPhraseTail) return false;
  }

  logContinuationFragmentIgnored(t);
  return true;
}

// ── Build prompts from interview context ─────────────────────────────

function isChineseInterview(ctx: InterviewContext): boolean {
  return (
    ctx.language === "zh" || ctx.language.toLowerCase().includes("chinese")
  );
}

function buildChoiceSuffix(
  type: string,
  opts: { options: string[]; allowMultiple?: boolean } | null | undefined,
  isZh: boolean,
): string {
  if (
    (type !== "SINGLE_CHOICE" && type !== "MULTIPLE_CHOICE") ||
    !opts?.options?.length
  ) {
    return "";
  }
  const labels = opts.options
    .map((o, i) => `${String.fromCharCode(65 + i)}, ${o}`)
    .join("; ");
  return bt(isZh, type === "MULTIPLE_CHOICE"
    ? SPOKEN.multipleChoiceSuffix(labels)
    : SPOKEN.singleChoiceSuffix(labels));
}

function buildGreeting(ctx: InterviewContext): string {
  const isZh = isChineseInterview(ctx);
  const firstQ = ctx.questions.sort((a, b) => a.order - b.order)[0];
  const q1Text = firstQ?.text || bt(isZh, SPOKEN.defaultQuestion);

  const opts = firstQ?.options as { options: string[]; allowMultiple?: boolean } | null | undefined;
  const isCodingOrWb = firstQ && (firstQ.type === "CODING" || firstQ.type === "WHITEBOARD");
  const spokenQuestion = isCodingOrWb
    ? bt(isZh, SPOKEN.codingWbIntro(firstQ.type))
    : `${q1Text}${buildChoiceSuffix(firstQ?.type ?? "", opts, isZh)}`;

  return bt(isZh, SPOKEN.greeting(ctx.aiName, ctx.title, ctx.questions.length, spokenQuestion));
}

function buildTransitionSayHello(
  questionIndex: number,
  nextQuestion: { text: string; type: string; options?: { options: string[]; allowMultiple?: boolean } | null },
  isZh: boolean
): string {
  const isCodingOrWb = nextQuestion.type === "CODING" || nextQuestion.type === "WHITEBOARD";
  const opts = nextQuestion.options as { options: string[]; allowMultiple?: boolean } | null | undefined;
  const qNum = questionIndex + 1;

  if (isCodingOrWb) {
    return bt(isZh, SPOKEN.transition.codingWb(qNum, bt(isZh, SPOKEN.codingWbIntro(nextQuestion.type))));
  }
  return bt(isZh, SPOKEN.transition.normal(qNum, nextQuestion.text, buildChoiceSuffix(nextQuestion.type, opts, isZh)));
}

function buildResumeGreeting(ctx: InterviewContext, questionIndex: number): string {
  const isZh = isChineseInterview(ctx);
  const sortedQs = ctx.questions.sort((a, b) => a.order - b.order);
  const q = sortedQs[questionIndex];
  const qNum = questionIndex + 1;

  const opts = q?.options as { options: string[]; allowMultiple?: boolean } | null | undefined;
  const isCodingOrWb = q && (q.type === "CODING" || q.type === "WHITEBOARD");

  if (isCodingOrWb) {
    return bt(isZh, SPOKEN.resume.codingWb(qNum, bt(isZh, SPOKEN.codingWbIntro(q.type))));
  }
  return bt(isZh, SPOKEN.resume.normal(qNum, q?.text || "", buildChoiceSuffix(q?.type ?? "", opts, isZh)));
}

function buildReturnSayHello(
  questionIndex: number,
  question: { text: string; type: string; options?: { options: string[]; allowMultiple?: boolean } | null },
  isZh: boolean
): string {
  const isCodingOrWb = question.type === "CODING" || question.type === "WHITEBOARD";
  const qNum = questionIndex + 1;

  if (isCodingOrWb) {
    return bt(isZh, SPOKEN.returnTo.codingWb(qNum, bt(isZh, SPOKEN.codingWbIntro(question.type, "continue"))));
  }

  const opts = question.options as { options: string[]; allowMultiple?: boolean } | null | undefined;
  let optionsSuffix = "";
  const isChoice = question.type === "SINGLE_CHOICE" || question.type === "MULTIPLE_CHOICE";
  if (isChoice && opts?.options?.length) {
    const labels = opts.options.map((o, i) => `${String.fromCharCode(65 + i)}, ${o}`).join("; ");
    optionsSuffix = bt(isZh, SPOKEN.optionsList(labels));
  }
  return bt(isZh, SPOKEN.returnTo.normal(qNum, question.text, optionsSuffix));
}

function buildWrapUpSayHello(isZh: boolean): string {
  return bt(isZh, SPOKEN.wrapUp);
}

function buildFarewellSayHello(isZh: boolean): string {
  return bt(isZh, SPOKEN.farewell);
}

async function summarizeQuestion(
  questionText: string,
  transcript: TranscriptEntry[],
  isZh: boolean
): Promise<string> {
  if (transcript.length === 0) return "";

  const t = transcript
    .map((m) => `${m.role === "user" ? "Participant" : "Interviewer"}: ${m.text}`)
    .join("\n");

  try {
    const result = await callRelayLLM(bt(isZh, PROMPTS.summarize(questionText, t)));
    log.info(`Q summary: "${result.slice(0, 100)}..."`);
    return result;
  } catch (err) {
    log.error("LLM summarization failed:", err);
    return bt(isZh, PROMPTS.summaryError);
  }
}

// ── Relay server ────────────────────────────────────────────────────

function openStreamingAsr(asrConfig: BigModelAsrConfig, requestId: string) {
  return connectStreamingAsr({
    provider: ASR_PROVIDER,
    apiKey: ASR_PROVIDER_API_KEY,
    appId: ASR_APP_ID, accessToken: ASR_ACCESS_TOKEN, resourceId: ASR_RESOURCE_ID,
    requestId, config: asrConfig, noiseThreshold: ASR_PROVIDER === "seed" ? undefined : QWEN_ASR_NOISE_THRESHOLD,
    sarvamModel: SARVAM_ASR_MODEL, sarvamMode: SARVAM_ASR_MODE,
  });
}

assertRelayAuthConfigured(log);
const wss = new WebSocketServer({
  port: RELAY_PORT,
  host: process.env.VOICE_RELAY_HOST || undefined,
  maxPayload: RELAY_MAX_PAYLOAD_BYTES,
  verifyClient: ({ req }: { req: import("node:http").IncomingMessage }) => isAllowedOrigin(req),
});
log.info(`ASR: provider=${ASR_PROVIDER}, model/resource=${ASR_PROVIDER === "sarvam" ? SARVAM_ASR_MODEL : ASR_PROVIDER === "qwen" ? QWEN_ASR_MODEL : ASR_PROVIDER === "qwen-audio" ? QWEN_AUDIO_ASR_MODEL : ASR_RESOURCE_ID}`);
log.info(`ASR VAD: silence=${ASR_PROVIDER === "sarvam" ? SARVAM_ASR_SILENCE_MS : ASR_END_WINDOW_MS}ms${ASR_PROVIDER === "seed" ? `, force_to_speech=${ASR_FORCE_SPEECH_MS}ms` : `, noise_threshold=${QWEN_ASR_NOISE_THRESHOLD}`}`);
log.info(`ASR final coalescing: normal=${ASR_FINAL_COALESCE_MS}ms, long=${ASR_LONG_FINAL_COALESCE_MS}ms, quiet=${ASR_PENDING_FINAL_QUIET_MS}ms, active_speech_hold=${ASR_ACTIVE_SPEECH_HOLD_MS}ms, max_active_hold=${ASR_PROVIDER === "seed" ? `${ASR_MAX_ACTIVE_SPEECH_HOLD_MS}ms` : "disabled"}, session_max_speech=${ASR_PROVIDER === "seed" ? `${ASR_SESSION_MAX_CONTINUOUS_SPEECH_MS}ms` : "disabled"}, stuck_rotate=${EFFECTIVE_STUCK_TEXT_ROTATE_MS}ms, interim_stall_commit=${EFFECTIVE_INTERIM_STALL_COMMIT_MS}ms`);
if (ASR_PROVIDER !== "seed") {
  log.info(`ASR turn-taking (${ASR_PROVIDER}): sarvam_silence=${SARVAM_ASR_SILENCE_MS}ms, coalesce normal=${SARVAM_FINAL_COALESCE_MS}ms, long=${SARVAM_LONG_FINAL_COALESCE_MS}ms, ack=${SARVAM_ACK_FINAL_COALESCE_MS}ms, incomplete=${SARVAM_INCOMPLETE_FINAL_COALESCE_MS}ms, filler_max_hold=${NON_SEED_FILLER_ONLY_MAX_HOLD_MS}ms, speech_start_max_hold=${NON_SEED_SPEECH_START_MAX_HOLD_MS}ms, wait_nudge=${NON_SEED_WAIT_NUDGE_MS}ms`);
}
if (TTS_PROVIDER === "sarvam") {
  const sarvamTts = getSarvamTtsOptions();
  log.info(`TTS: provider=sarvam, model=${sarvamTts.model || "bulbul:v3"}, speaker=${sarvamTts.speaker || "shubh"}`);
} else {
  const ttsAuthResolved = getTtsAuth();
  log.info(`TTS: provider=volc, resource=${ttsAuthResolved.resourceId}, auth=AppId+AccessKey(${ttsAuthResolved.appId})`);
}
if (VISION_LLM_API_KEY) {
  log.info(
    `Vision LLM: ${VISION_LLM_MODEL}${VISION_LLM_RETRY_MODEL !== VISION_LLM_MODEL ? ` (retry: ${VISION_LLM_RETRY_MODEL})` : ""}, max_tokens=${VISION_LLM_MAX_TOKENS}`,
  );
}
logRelayLlmStartup();
log.info(`Listening on ws://localhost:${RELAY_PORT}`);

wss.on("connection", (browserWs) => {
  log.info("Browser connected, waiting for init...");

  const timeout = setTimeout(() => {
    log.error("No init message received within 10s");
    browserWs.close();
  }, 10000);

  const handler = (data: Buffer) => {
    try {
      const msg = JSON.parse(data.toString());
      if (msg.type === "mic_test") {
        clearTimeout(timeout);
        browserWs.removeListener("message", handler);
        if (!checkRelayTicket(browserWs, msg)) return;
        handleMicTestConnection(browserWs, typeof msg.language === "string" ? msg.language : undefined);
      } else if (msg.type === "init" && msg.context) {
        clearTimeout(timeout);
        browserWs.removeListener("message", handler);
        const context = authorizeRelayInit(browserWs, msg);
        if (!context) return;
        handleBrowserConnection(browserWs, context as unknown as InterviewContext);
      }
    } catch {
      // Not JSON, ignore
    }
  };
  browserWs.on("message", handler);
});

// ── Mic test handler (ASR-only, no LLM/TTS) ────────────────────────

async function handleMicTestConnection(browserWs: WebSocket, language?: string) {
  log.info("Mic test mode");

  let asrWs: StreamingAsrConnection | null = null;
  let asrAlive = false;
  let keepAliveInterval: ReturnType<typeof setInterval> | null = null;
  const asrSession = createAsrSessionState();
  let intentionalClose = false;
  let asrReconnecting = false;
  let lastAsrAudioSentAt = 0;
  const pendingAudioChunks: Buffer[] = [];

  const autoTimeout = setTimeout(() => {
    log.info("Mic test auto-timeout");
    if (browserWs.readyState === WebSocket.OPEN) {
      browserWs.send(JSON.stringify({ type: "timeout" }));
    }
    cleanup();
  }, 10 * 60 * 1000);

  function cleanup() {
    intentionalClose = true;
    clearTimeout(autoTimeout);
    if (keepAliveInterval) {
      clearInterval(keepAliveInterval);
      keepAliveInterval = null;
    }
    if (asrAlive && asrWs && asrWs.readyState === WebSocket.OPEN) {
      try {
        asrWs.finish();
      } catch { /* ignore */ }
    }
    asrWs?.removeAllListeners();
    asrWs?.close();
    asrWs = null;
    asrAlive = false;
    pendingAudioChunks.length = 0;
  }

  function sendMicTestAudio(audio: Buffer) {
    if (!asrAlive || !asrWs || asrWs.readyState !== WebSocket.OPEN) {
      pendingAudioChunks.push(audio);
      while (pendingAudioChunks.length > ASR_MAX_PENDING_CHUNKS) {
        pendingAudioChunks.shift();
      }
      return;
    }
    asrWs.sendAudio(audio);
    lastAsrAudioSentAt = Date.now();
  }

  function flushPendingAudio() {
    while (
      pendingAudioChunks.length > 0 &&
      asrAlive &&
      asrWs?.readyState === WebSocket.OPEN
    ) {
      const audio = pendingAudioChunks.shift();
      if (audio) sendMicTestAudio(audio);
    }
  }

  function bindAsrMessageHandlers(ws: StreamingAsrConnection) {
    ws.on("message", (data: Buffer) => {
      try {
        if (asrWs !== ws) return;
        const resp = ws.parseMessage(Buffer.from(data));
        if (!resp) return;
        // VAD-only signal: nothing to transcribe for the mic test.
        if (resp.speechEvent && resp.speechEvent.type !== "final") return;

        if (resp.errorCode != null) {
          log.error(`Mic test ASR error: ${resp.errorCode} ${resp.errorMessage}`);
          if (asrWs === ws) {
            asrAlive = false;
            ws.close();
          }
          return;
        }
        // Volcengine repeats every settled segment on each packet, so act on the single
        // uncommitted update rather than re-announcing finished segments.
        const update = deriveAsrSessionUpdate(asrSession, resp, ASR_PROVIDER !== "seed");
        if (!update.changed) return;

        if (browserWs.readyState === WebSocket.OPEN) {
          browserWs.send(JSON.stringify({
            type: "asr", ...ASR_TRANSCRIPT_METADATA,
            data: { results: [{ text: update.text, definite: update.definite }] },
          }));
          if (update.definite) {
            browserWs.send(JSON.stringify({ type: "asr_ended", ...ASR_TRANSCRIPT_METADATA, text: update.text.trim() }));
          }
        }
        if (update.definite) {
          markAsrSessionCommitted(asrSession);
        }
      } catch (err) {
        log.error("Mic test ASR parse error:", err);
      }
    });

    ws.on("error", (err: Error) => {
      log.error("Mic test ASR error:", err.message);
    });

    ws.on("close", () => {
      if (asrWs !== ws) return;
      asrAlive = false;
      asrWs = null;
      if (intentionalClose || browserWs.readyState !== WebSocket.OPEN || asrReconnecting) {
        return;
      }
      asrReconnecting = true;
      log.info("Mic test ASR closed — reconnecting for continuous transcription");
      void connectMicTestAsr(false)
        .catch((err) => {
          log.error("Mic test ASR reconnect failed:", err);
          if (browserWs.readyState === WebSocket.OPEN) {
            browserWs.send(JSON.stringify({ type: "disconnected" }));
          }
        })
        .finally(() => {
          asrReconnecting = false;
        });
    });
  }

  async function connectMicTestAsr(isInitial: boolean): Promise<void> {
    if (asrWs) {
      asrWs.removeAllListeners();
      try {
        asrWs.close();
      } catch { /* ignore */ }
      asrWs = null;
      asrAlive = false;
    }

    const reqid = randomUUID().replace(/-/g, "");
    const asrConfig: BigModelAsrConfig = {
      language: ASR_PROVIDER === "seed" ? resolveBigModelAsrLanguage(language) : language,
      format: "pcm", rate: 16000, bits: 16, channels: 1, codec: "raw",
      showUtterance: true, resultType: "full", enablePunc: true,
      endWindowSize: MIC_TEST_ASR_END_WINDOW_MS,
      forceToSpeechTime: ASR_FORCE_SPEECH_MS,
    };

    const connectStartedAt = Date.now();
    const nextWs = await openStreamingAsr(asrConfig, reqid);
    if (intentionalClose || browserWs.readyState !== WebSocket.OPEN) {
      nextWs.close();
      return;
    }

    // Each websocket reports a cumulative transcript of its own audio only.
    resetAsrSessionState(asrSession);
    asrWs = nextWs;

    asrAlive = true;
    lastAsrAudioSentAt = Date.now();
    bindAsrMessageHandlers(nextWs);
    // Prime allocation after handlers are attached; Qwen configuration has been acknowledged.
    nextWs.sendAudio(Buffer.alloc(3200));
    flushPendingAudio();
    log.info(
      `Mic test ASR primed in ${Date.now() - connectStartedAt}ms${isInitial ? "" : " (reconnected)"}`,
    );

    if (isInitial && browserWs.readyState === WebSocket.OPEN) {
      browserWs.send(JSON.stringify({ type: "ready" }));
    }
  }

  browserWs.on("message", (data) => {
    try {
      const msg = JSON.parse(data.toString());
      if (msg.type === "audio" && msg.data) {
        sendMicTestAudio(Buffer.from(msg.data, "hex"));
      }
    } catch { /* ignore */ }
  });

  browserWs.on("close", () => {
    log.info("Mic test: browser disconnected");
    cleanup();
  });

  try {
    await connectMicTestAsr(true);

    keepAliveInterval = setInterval(() => {
      if (!asrAlive || !asrWs || asrWs.readyState !== WebSocket.OPEN) {
        return;
      }
      if (Date.now() - lastAsrAudioSentAt >= MIC_TEST_ASR_IDLE_KEEPALIVE_MS) {
        sendMicTestAudio(Buffer.alloc(3200));
      }
    }, MIC_TEST_ASR_IDLE_KEEPALIVE_MS / 2);
  } catch (err) {
    log.error("Mic test connection failed:", err);
    if (browserWs.readyState === WebSocket.OPEN) {
      browserWs.send(JSON.stringify({
        type: "error",
        message: `Mic test failed: ${err instanceof Error ? err.message : String(err)}`,
      }));
    }
    browserWs.close();
    cleanup();
  }
}

// ── Interview handler ───────────────────────────────────────────────

async function handleBrowserConnection(browserWs: WebSocket, ctx: InterviewContext) {
  // ── ASR state ──────────────────────────────────────────────────
  let asrWs: StreamingAsrConnection | null = null;
  let asrAlive = false;
  let asrConnectGeneration = 0;
  let keepAliveInterval: ReturnType<typeof setInterval> | null = null;

  // ── TTS state ──────────────────────────────────────────────────
  let ttsAbortController: AbortController | null = null;
  let ttsSpeaking = false;
  let pendingPlaybackAck: {
    utteranceId: string;
    complete: () => void;
  } | null = null;

  // When true, definite ASR results are dropped (only used for barge-in).
  // Set during LLM generation + TTS playback to prevent echo loops.
  // Cleared after barge-in or when the response cycle finishes.
  let suppressAsrResults = false;
  /** Definite user text captured while suppressAsrResults (flushed after reopenAsr). */
  let pendingUserUtteranceWhileSuppressed = "";
  /** User final arrived while handleUserUtterance was already running (asr_ended already sent to client). */
  let queuedUserUtteranceWhileGenerating = "";

  // ── Per-question state ──────────────────────────────────────────
  let currentQuestionIndex = 0;
  const questionSummaries: string[] = [];
  let questionTranscript: TranscriptEntry[] = [];
  const asrSession = createAsrSessionState();
  /**
   * Speech carried over from earlier ASR websockets after a rotation. The current session
   * only reports its own audio, so the pending turn is this prefix plus whatever the live
   * session has transcribed since.
   */
  let pendingAsrFinalPrefix = "";
  let pendingAsrFinalText = "";
  let pendingAsrFinalTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingAsrFinalStartedAt = 0;
  let pendingAsrFinalLastChangedAt = 0;
  let asrRotationRecoveryUntil = 0;
  let asrRotationPending = false;
  const pendingAsrRotationAudio: Buffer[] = [];
  /**
   * Backstop for a provider that stops endpointing: the newest interim and when it last grew, so a
   * turn can be committed on our own silence detection instead of waiting for `definite`.
   */
  let asrInterimStallText = "";
  let asrInterimStallChangedAt = 0;
  let asrInterimStallTimer: ReturnType<typeof setTimeout> | null = null;
  let lastUserAudioActivityAt = 0;
  /** Provider VAD (Sarvam): is the speaker talking right now, before any transcript? */
  const providerSpeech = createProviderSpeechState();
  let asrSessionFirstSpeechAt = 0;
  let lastAsrStuckRotationAt = 0;
  let consecutiveDuplicateSkips = 0;
  let heldBargeInInterimText = "";
  let heldBargeInAsr: StreamingAsrConnection | null = null;
  let preserveAsrOnReopen = false;
  let heldBargeInInterimTimer: ReturnType<typeof setTimeout> | null = null;
  let heldBargeInInterimStartedAt = 0;
  let isTransitioning = false;
  let transitionGeneration = 0;
  let pendingManualTransitionDirection: "next" | "previous" | null = null;
  let interviewDone = false;
  /** True as soon as we start farewell shutdown; blocks duplicate ASR finals until interviewDone. */
  let endingInterview = false;

  // ── Agent context state ────────────────────────────────────────
  let currentCodeContent = "";
  let currentCodeLanguage = "plaintext";
  let latestWhiteboardImage = "";
  let whiteboardDirty = false;
  let cachedWhiteboardDescription = "";
  let lastResponseWasCorrection = false;
  const recentAgentResponses: string[] = [];
  let pendingWhiteboardVision = false;
  const pendingWhiteboardSnapshotRequests = new Map<string, (hasImage: boolean) => void>();

  // ── Final-response state ──────────────────────────────────────
  let awaitingFinalResponse = false;
  let finalResponseTimeout: ReturnType<typeof setTimeout> | null = null;
  let pendingLastQuestionTimeout: ReturnType<typeof setTimeout> | null = null;

  // ── LLM-controlled response state ─────────────────────────────
  let generatingResponse = false;
  let userTurnsOnCurrentQ = 0;
  /** Wall time when the latest assistant line was appended to questionTranscript (split-noise heuristic). */
  let lastAssistantMessageWallClockMs = 0;
  const recentAcceptedUserFinals: RecentAsrFinal[] = [];

  // ── Non-Seed turn-taking state ────────────────────────────────
  /** Last time real microphone audio was forwarded to ASR (keep-alive silence is skipped then). */
  let lastRealAudioForwardedAt = 0;
  /** A pending final whose commit timer is paused because the provider heard speech start again. */
  let pendingHeldForSpeechStart = false;
  let speechStartHoldTimer: ReturnType<typeof setTimeout> | null = null;
  /** The speech-start hold already ran for the current final; noise must not pause it again. */
  let speechStartHoldUsed = false;
  /** After the model answered [WAIT]: one gentle prompt if the candidate stays silent. */
  let waitNudgeTimer: ReturnType<typeof setTimeout> | null = null;
  /** When the current [WAIT] began, to cap how long mic noise can postpone the nudge. */
  let waitNudgeStartedAt = 0;
  /** Question on which a forced follow-up-limit [NEXT] was already turned into [WAIT] once. */
  let forcedNextDeferredForQuestion = -1;
  /** Text the interviewer is currently speaking, to recognise speaker echo in barge-in candidates. */
  let currentTtsText = "";
  /**
   * The committed user turn the in-flight response answers. Until the reply has been heard in full
   * it can be retracted and merged with what the candidate says next (non-Seed only).
   */
  let inflightUserTurn: {
    text: string;
    abort: AbortController;
    ttsStarted: boolean;
    ttsStartedAt: number;
    recentFinalsBefore: RecentAsrFinal[];
    agentResponsesBefore: string[];
    correctionBefore: boolean;
  } | null = null;

  function rememberAcceptedUserFinal(text: string) {
    const finalText = text.replace(/\s+/g, " ").trim();
    if (!finalText) return;

    const last = recentAcceptedUserFinals[recentAcceptedUserFinals.length - 1];
    if (last && shouldSuppressAnsweredAsrFinal(last.text, finalText)) {
      last.text = mergeAsrSegments(last.text, finalText);
      last.at = Date.now();
      return;
    }

    recentAcceptedUserFinals.push({ text: finalText, at: Date.now() });
    while (recentAcceptedUserFinals.length > 8) recentAcceptedUserFinals.shift();
  }

  function shouldSuppressRecentUserFinalReplay(text: string): boolean {
    const currentQuestionAlreadyHasUser = questionTranscript.some((entry) => entry.role === "user");
    if (currentQuestionAlreadyHasUser && !generatingResponse && !suppressAsrResults && !isTransitioning) {
      return false;
    }

    return shouldSuppressRecentAsrFinal(
      text,
      recentAcceptedUserFinals,
      Date.now(),
      {
        ttlMs: ASR_RECENT_FINAL_REPLAY_TTL_MS,
        minComparisonUnits: ASR_RECENT_FINAL_REPLAY_MIN_UNITS,
      },
    );
  }

  function settleWhiteboardSnapshotRequest(requestId: string, hasImage: boolean) {
    const resolve = pendingWhiteboardSnapshotRequests.get(requestId);
    if (!resolve) return;
    pendingWhiteboardSnapshotRequests.delete(requestId);
    resolve(hasImage);
  }

  function settleAllWhiteboardSnapshotRequests(hasImage: boolean) {
    for (const [requestId, resolve] of Array.from(pendingWhiteboardSnapshotRequests.entries())) {
      pendingWhiteboardSnapshotRequests.delete(requestId);
      resolve(hasImage);
    }
  }

  async function requestFreshWhiteboardSnapshot(reason: string): Promise<boolean> {
    if (browserWs.readyState !== WebSocket.OPEN) return false;

    const requestId = randomUUID();
    return await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        pendingWhiteboardSnapshotRequests.delete(requestId);
        log.warn(`Whiteboard snapshot request timed out (${reason})`);
        resolve(false);
      }, WHITEBOARD_SNAPSHOT_REQUEST_TIMEOUT_MS);

      pendingWhiteboardSnapshotRequests.set(requestId, (hasImage) => {
        clearTimeout(timer);
        resolve(hasImage);
      });

      browserWs.send(JSON.stringify({
        type: "whiteboard_snapshot_request",
        requestId,
        reason,
      }));
    });
  }

  const sortedQuestions = ctx.questions.sort((a, b) => a.order - b.order);
  const configIsZh = isChineseInterview(ctx);
  let isZh = configIsZh;

  const userLangSamples: string[] = [];
  function updateUserLanguage(text: string) {
    if (!text || text.length < 3) return;
    userLangSamples.push(text);
    if (userLangSamples.length > 5) userLangSamples.shift();

    const combined = userLangSamples.join(" ");
    const cjkChars = (combined.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length;
    const totalChars = combined.replace(/\s+/g, "").length;
    if (totalChars === 0) return;

    const cjkRatio = cjkChars / totalChars;
    const detectedZh = cjkRatio > 0.3;
    if (detectedZh !== isZh) {
      isZh = detectedZh;
      log.info(`User language detected: ${detectedZh ? "zh" : "en"} (CJK ratio: ${(cjkRatio * 100).toFixed(0)}%, overriding config=${configIsZh ? "zh" : "en"})`);
    }
  }

  const startIdx = ctx.startQuestionIndex ?? 0;
  if (startIdx > 0 && startIdx < sortedQuestions.length) {
    currentQuestionIndex = startIdx;
  }

  log.info(
    `Interview: "${ctx.title}" (${sortedQuestions.length} questions, lang=${ctx.language}, startQ=${currentQuestionIndex}, followUpDepth=${ctx.followUpDepth})`
  );

  const NEXT_TOKEN = "[NEXT]";
  const PREV_TOKEN = "[PREV]";
  /** Non-Seed only: the model's way of saying "they are not finished — say nothing". */
  const WAIT_TOKEN = "[WAIT]";

  function clearAsrInterimStall() {
    if (asrInterimStallTimer) {
      clearTimeout(asrInterimStallTimer);
      asrInterimStallTimer = null;
    }
    asrInterimStallText = "";
    asrInterimStallChangedAt = 0;
  }

  function clearSpeechStartHold() {
    pendingHeldForSpeechStart = false;
    if (speechStartHoldTimer) {
      clearTimeout(speechStartHoldTimer);
      speechStartHoldTimer = null;
    }
  }

  function clearWaitNudge() {
    if (waitNudgeTimer) {
      clearTimeout(waitNudgeTimer);
      waitNudgeTimer = null;
    }
    waitNudgeStartedAt = 0;
  }

  function clearPendingAsrFinal() {
    if (pendingAsrFinalTimer) {
      clearTimeout(pendingAsrFinalTimer);
      pendingAsrFinalTimer = null;
    }
    clearSpeechStartHold();
    speechStartHoldUsed = false;
    clearWaitNudge();
    clearAsrInterimStall();
    pendingAsrFinalText = "";
    pendingAsrFinalPrefix = "";
    pendingAsrFinalStartedAt = 0;
    pendingAsrFinalLastChangedAt = 0;
    asrRotationRecoveryUntil = 0;
    markAsrSessionCommitted(asrSession);
  }

  /** Combine speech retained across an ASR rotation with the live session's transcript. */
  function pendingTextForSessionUpdate(sessionText: string): string {
    return combineAsrSessionText(pendingAsrFinalPrefix, sessionText, ASR_PROVIDER !== "seed");
  }

  function clearHeldBargeInInterim() {
    if (heldBargeInInterimTimer) {
      clearTimeout(heldBargeInInterimTimer);
      heldBargeInInterimTimer = null;
    }
    heldBargeInInterimText = "";
    heldBargeInAsr = null;
    heldBargeInInterimStartedAt = 0;
  }

  function getAsrFinalCoalesceDelay(text: string): number {
    if (ASR_PROVIDER !== "seed") {
      return asrCoalesceTargetMs({
        text,
        normalMs: SARVAM_FINAL_COALESCE_MS,
        longMs: SARVAM_LONG_FINAL_COALESCE_MS,
        ackMs: SARVAM_ACK_FINAL_COALESCE_MS,
        incompleteMs: SARVAM_INCOMPLETE_FINAL_COALESCE_MS,
      });
    }
    const kind = asrFinalCoalesceClass(text);
    if (kind === "short") return ASR_SHORT_FINAL_COALESCE_MS;
    if (kind === "long") return ASR_LONG_FINAL_COALESCE_MS;
    return ASR_FINAL_COALESCE_MS;
  }

  function isProviderSpeechHolding(): boolean {
    return providerSpeechHolding(providerSpeech, Date.now(), {
      finalGraceMs: PROVIDER_SPEECH_FINAL_GRACE_MS,
      maxHoldMs: PROVIDER_SPEECH_MAX_HOLD_MS,
    });
  }

  /**
   * Provider VAD event. On speech start, a pending turn is kept open: the speaker paused
   * and carried on, and committing now would answer them mid-sentence.
   */
  function handleProviderSpeechEvent(event: NonNullable<AsrResponse["speechEvent"]>) {
    noteProviderSpeechEvent(providerSpeech, event, Date.now());
    if (event.type !== "start") return;
    lastUserAudioActivityAt = Date.now();
    if (interviewDone) return;
    // Non-Seed (Sarvam): pause the pending commit until the next final, postpone a [WAIT] nudge.
    // flushPendingAsrFinal still holds while the provider reports the speaker talking.
    if (ASR_PROVIDER !== "seed") {
      handleProviderSpeechStart();
      return;
    }
    if (pendingAsrFinalText && pendingAsrFinalTimer) {
      clearTimeout(pendingAsrFinalTimer);
      pendingAsrFinalTimer = setTimeout(() => {
        flushPendingAsrFinal("coalesced");
      }, ASR_ACTIVE_SPEECH_HOLD_MS);
      log.info(`ASR speech resumed — holding turn: "${pendingAsrFinalText.slice(0, 80)}"`);
    }
  }

  function noteIncomingAudioActivity(pcm: Buffer) {
    if (pcm.length < 2) return;

    let sumSq = 0;
    let samples = 0;
    for (let offset = 0; offset + 1 < pcm.length; offset += 2) {
      const sample = pcm.readInt16LE(offset) / 32768;
      sumSq += sample * sample;
      samples++;
    }
    if (samples === 0) return;

    const rms = Math.sqrt(sumSq / samples);
    if (rms >= ASR_AUDIO_ACTIVITY_RMS_THRESHOLD) {
      lastUserAudioActivityAt = Date.now();
    }
  }

  function shouldHoldPendingAsrFinalForActiveSpeech(finalText: string): boolean {
    if (!finalText || ASR_ACTIVE_SPEECH_HOLD_MS <= 0) return false;
    const wordCount = finalText.split(/\s+/).filter(Boolean).length;
    const shortText = wordCount < 12 && finalText.length < 80;
    if (shortText) {
      if (ASR_PROVIDER === "seed") return false;
      // Other providers hold a short pending text only while it sounds unfinished ("So, um, the
      // example is"), and only briefly: room noise must not keep "Yes." or a complete short answer
      // waiting for the long-answer release valve.
      const tail = classifyAsrTurnTail(finalText);
      if (tail === "ack" || tail === "complete") return false;
      const unchangedMs = pendingAsrFinalLastChangedAt > 0 ? Date.now() - pendingAsrFinalLastChangedAt : 0;
      if (unchangedMs >= SARVAM_INCOMPLETE_FINAL_COALESCE_MS + NON_SEED_SHORT_ACTIVE_HOLD_MS) return false;
    }
    const heldForMs = pendingAsrFinalStartedAt ? Date.now() - pendingAsrFinalStartedAt : 0;
    const recentlyChanged =
      pendingAsrFinalLastChangedAt > 0 &&
      Date.now() - pendingAsrFinalLastChangedAt < ASR_PENDING_FINAL_QUIET_MS;
    if (recentlyChanged) return true;

    const micStillActive = Date.now() - lastUserAudioActivityAt < ASR_ACTIVE_SPEECH_HOLD_MS;
    const holdAction = activeSpeechHoldAction({
      micStillActive,
      heldForMs,
      // Qwen streams remain open while healthy. The Seed duration backstop
      // must not cut Qwen's audio in the middle of a long, progressing answer.
      maxHoldMs: ASR_PROVIDER === "seed" ? ASR_MAX_ACTIVE_SPEECH_HOLD_MS : 0,
      // A reconnect briefly interrupts both the provider transcript and the
      // microphone activity signal. Keep the carried turn open through that gap.
      rotationRecoveryActive: Date.now() < asrRotationRecoveryUntil,
    });
    if (holdAction === "release") return false;

    if (holdAction === "rotate") {
      log.warn(
        `ASR active-speech hold reached ${ASR_MAX_ACTIVE_SPEECH_HOLD_MS}ms; rotating ASR session (keeping pending text)`,
      );
      pendingAsrFinalStartedAt = Date.now();
      rotateAsrSession();
      return true;
    }

    const textStuckMs =
      pendingAsrFinalLastChangedAt > 0
        ? Date.now() - pendingAsrFinalLastChangedAt
        : 0;
    // Non-Seed providers have no max-hold valve; sustained room noise must not strand the turn.
    if (ASR_PROVIDER !== "seed" && textStuckMs >= NON_SEED_ACTIVE_SPEECH_RELEASE_MS) {
      log.warn(`ASR pending text unchanged ${textStuckMs}ms while mic active; releasing turn`);
      return false;
    }
    const sinceLastStuckRotation = lastAsrStuckRotationAt > 0
      ? Date.now() - lastAsrStuckRotationAt
      : Infinity;
    if (
      EFFECTIVE_STUCK_TEXT_ROTATE_MS > 0 &&
      textStuckMs >= EFFECTIVE_STUCK_TEXT_ROTATE_MS &&
      sinceLastStuckRotation >= EFFECTIVE_STUCK_TEXT_ROTATE_MS
    ) {
      log.warn(
        `ASR text stuck for ${textStuckMs}ms while mic active; rotating ASR session to recover`,
      );
      lastAsrStuckRotationAt = Date.now();
      rotateAsrSession();
      return true;
    }

    if (
      ASR_PROVIDER === "seed" &&
      ASR_SESSION_MAX_CONTINUOUS_SPEECH_MS > 0 &&
      asrSessionFirstSpeechAt > 0 &&
      Date.now() - asrSessionFirstSpeechAt > ASR_SESSION_MAX_CONTINUOUS_SPEECH_MS
    ) {
      log.warn(
        `ASR session continuous speech exceeded ${ASR_SESSION_MAX_CONTINUOUS_SPEECH_MS}ms; rotating ASR session (keeping pending text)`,
      );
      rotateAsrSession();
      return true;
    }

    return true;
  }

  /**
   * Disconnect and reconnect the ASR engine WITHOUT clearing pendingAsrFinalText.
   * Prevents mid-sentence cutoff while refreshing a degraded ASR session.
   */
  function rotateAsrSession() {
    asrRotationPending = true;
    asrRotationRecoveryUntil = Date.now() + ASR_LONG_FINAL_COALESCE_MS;
    asrIntentionalClose = true;
    if (keepAliveInterval) {
      clearInterval(keepAliveInterval);
      keepAliveInterval = null;
    }
    if (asrWs && asrWs.readyState === WebSocket.OPEN && asrAlive) {
      try {
        asrWs.finish();
      } catch { /* ignore */ }
    }
    if (asrWs) {
      asrWs.removeAllListeners();
      try { asrWs.close(); } catch { /* ignore */ }
    }
    asrWs = null;
    asrAlive = false;
    asrSessionFirstSpeechAt = 0;
    // The replacement websocket transcribes only the audio that follows, so what the old
    // session already heard has to be carried forward explicitly.
    pendingAsrFinalPrefix = pendingAsrFinalText || asrInterimStallText || pendingAsrFinalPrefix;
    connectAsr().catch(log.error);
  }

  function flushHeldBargeInInterim(reason: string) {
    const rawText = heldBargeInInterimText.trim();
    clearHeldBargeInInterim();

    if (!rawText || rawText.length < 2 || interviewDone || endingInterview || isTransitioning) return;

    let finalText = collapseInternalAsrRepetitions(rawText);

    const lastUserTurn = [...questionTranscript].reverse().find((e) => e.role === "user");
    if (lastUserTurn) {
      finalText = trimCrossTurnOverlap(lastUserTurn.text, finalText);
      if (!finalText.trim()) return;
    }

    log.info(`ASR barge-in interim promoted (${reason}): "${finalText.slice(0, 80)}"`);
    if (browserWs.readyState === WebSocket.OPEN) {
      browserWs.send(JSON.stringify({ type: "asr_ended", ...ASR_TRANSCRIPT_METADATA, text: finalText }));
    }
    preserveAsrOnReopen = false;
    handleUserUtterance(finalText, { allowRecentReplay: true }).catch(log.error);
  }

  function holdBargeInInterim(text: string) {
    const trimmed = text.trim();
    if (trimmed.length < 2) return;

    heldBargeInInterimText = ASR_PROVIDER === "seed" && heldBargeInInterimText
      ? mergeAsrSegments(heldBargeInInterimText, trimmed)
      : trimmed;
    heldBargeInAsr = asrWs;
    if (ASR_PROVIDER !== "seed") preserveAsrOnReopen = true;

    if (heldBargeInInterimTimer) {
      clearTimeout(heldBargeInInterimTimer);
    }
    if (!heldBargeInInterimStartedAt) {
      heldBargeInInterimStartedAt = Date.now();
    }

    // Promoting this as its own turn while the speaker is still going splits one answer across
    // several turns, each drawing its own reply that then gets barged into as well. Wait for the
    // microphone to go quiet, the same way the pending-final path does, but never indefinitely —
    // sustained room noise would otherwise strand the turn.
    const promoteIfSettled = () => {
      heldBargeInInterimTimer = null;
      const heldForMs = Date.now() - heldBargeInInterimStartedAt;
      const holdAction = activeSpeechHoldAction({
        micStillActive:
          Date.now() - lastUserAudioActivityAt < ASR_ACTIVE_SPEECH_HOLD_MS,
        heldForMs,
        maxHoldMs: ASR_PROVIDER === "seed" ? ASR_MAX_ACTIVE_SPEECH_HOLD_MS : 0,
      });
      if (holdAction !== "release") {
        if (holdAction === "rotate") {
          log.warn(
            `ASR barge-in interim hold reached ${ASR_MAX_ACTIVE_SPEECH_HOLD_MS}ms; rotating ASR session instead of splitting active speech`,
          );
          heldBargeInInterimStartedAt = Date.now();
          rotateAsrSession();
        }
        heldBargeInInterimTimer = setTimeout(promoteIfSettled, ASR_ACTIVE_SPEECH_HOLD_MS);
        return;
      }
      flushHeldBargeInInterim("no-final-after-barge-in");
    };

    heldBargeInInterimTimer = setTimeout(
      promoteIfSettled,
      getAsrFinalCoalesceDelay(heldBargeInInterimText),
    );
  }

  function sendAsrInterim(text: string) {
    if (browserWs.readyState !== WebSocket.OPEN) return;
    browserWs.send(JSON.stringify({
      type: "asr", ...ASR_TRANSCRIPT_METADATA,
      data: { results: [{ text, definite: false }] },
    }));
  }

  function sendAsrPending(text: string, delayMs: number) {
    if (browserWs.readyState !== WebSocket.OPEN) return;
    browserWs.send(JSON.stringify({
      type: "asr_pending", ...ASR_TRANSCRIPT_METADATA,
      text,
      delayMs,
    }));
  }

  function sendAsrCancelled(reason: string) {
    if (browserWs.readyState !== WebSocket.OPEN) return;
    browserWs.send(JSON.stringify({
      type: "asr_cancelled",
      reason,
    }));
  }

  function flushPendingAsrFinal(reason: string) {
    const rawText = pendingAsrFinalText.trim();
    if (!rawText || rawText.length < 2 || interviewDone || endingInterview || isTransitioning) {
      clearPendingAsrFinal();
      return;
    }

    if (isProviderSpeechHolding()) {
      if (pendingAsrFinalTimer) clearTimeout(pendingAsrFinalTimer);
      pendingAsrFinalTimer = setTimeout(() => {
        flushPendingAsrFinal(reason.endsWith("speaker still talking") ? reason : `${reason}, speaker still talking`);
      }, ASR_ACTIVE_SPEECH_HOLD_MS);
      if (!reason.endsWith("speaker still talking")) {
        log.info(`ASR final held (${reason}, speaker still talking): "${rawText.slice(0, 80)}"`);
      }
      return;
    }

    if (shouldHoldPendingAsrFinalForActiveSpeech(rawText)) {
      if (pendingAsrFinalTimer) {
        clearTimeout(pendingAsrFinalTimer);
      }
      pendingAsrFinalTimer = setTimeout(() => {
        flushPendingAsrFinal(`${reason}, active speech guard`);
      }, ASR_ACTIVE_SPEECH_HOLD_MS);
      log.info(
        `ASR final held (${reason}, speech not settled): "${rawText.slice(0, 80)}"`,
      );
      return;
    }

    // A bare "Umm." is not a turn. Keep listening for the rest of the thought, then drop it.
    if (ASR_PROVIDER !== "seed" && classifyAsrTurnTail(rawText) === "filler_only") {
      const heldForMs = pendingAsrFinalStartedAt ? Date.now() - pendingAsrFinalStartedAt : 0;
      if (heldForMs < NON_SEED_FILLER_ONLY_MAX_HOLD_MS) {
        if (pendingAsrFinalTimer) clearTimeout(pendingAsrFinalTimer);
        const rearmMs = Math.max(250, Math.min(
          SARVAM_INCOMPLETE_FINAL_COALESCE_MS,
          NON_SEED_FILLER_ONLY_MAX_HOLD_MS - heldForMs,
        ));
        pendingAsrFinalTimer = setTimeout(() => {
          flushPendingAsrFinal(`${reason}, filler re-check`);
        }, rearmMs);
        log.info(`ASR filler-only final kept pending (${heldForMs}ms held): "${rawText.slice(0, 40)}"`);
        return;
      }
      log.info(`ASR filler-only final dropped after ${heldForMs}ms: "${rawText.slice(0, 40)}"`);
      clearPendingAsrFinal();
      sendAsrCancelled("filler_only");
      return;
    }

    clearPendingAsrFinal();

    let finalText = collapseInternalAsrRepetitions(rawText);

    const lastUserTurn = [...questionTranscript].reverse().find((e) => e.role === "user");
    if (lastUserTurn) {
      finalText = trimCrossTurnOverlap(lastUserTurn.text, finalText);
      if (!finalText.trim()) {
        sendAsrCancelled("cross_turn_overlap");
        return;
      }
    }

    if (
      shouldIgnoreVolcContinuationFragment(
        finalText,
        questionTranscript,
        lastAssistantMessageWallClockMs,
        isZh,
      )
    ) {
      sendAsrCancelled("continuation_fragment");
      return;
    }

    if (isDuplicateUserFinal(finalText)) {
      consecutiveDuplicateSkips++;
      log.info(`ASR FINAL (${reason}) skipped — duplicate of answered turn: "${finalText.slice(0, 72)}..."`);
      sendAsrCancelled("duplicate");
      if (consecutiveDuplicateSkips >= 2) {
        log.warn(`ASR stuck: ${consecutiveDuplicateSkips} consecutive duplicate skips — forcing reconnection`);
        consecutiveDuplicateSkips = 0;
        disconnectAsr();
        connectAsr().catch(log.error);
      }
      return;
    }

    consecutiveDuplicateSkips = 0;
    log.info(`ASR FINAL (${reason}): "${finalText.slice(0, 80)}"`);

    if (browserWs.readyState === WebSocket.OPEN) {
      browserWs.send(JSON.stringify({ type: "asr_ended", ...ASR_TRANSCRIPT_METADATA, text: finalText }));
    }

    preserveAsrOnReopen = false;
    handleUserUtterance(finalText).catch(log.error);
  }

  function pendingAsrFinalDelay(text: string): number {
    return asrPendingFinalDelayMs({
      coalesceTargetMs: getAsrFinalCoalesceDelay(text),
      quietFloorMs: ASR_PENDING_FINAL_QUIET_MS,
      quietElapsedMs: pendingAsrFinalLastChangedAt
        ? Date.now() - pendingAsrFinalLastChangedAt
        : 0,
    });
  }

  /**
   * Last-resort watch on an interim the provider has not endpointed, for the failure mode where
   * `definite` never arrives at all. It must not act as a second endpointer competing with
   * `end_window_size`: recognized text routinely freezes *mid-speech* while the recognizer is
   * uncertain, so a frozen interim alone does not mean the speaker stopped. Committing on that
   * signal cuts answers in half and, worse, starts the coalesce clock during a pause so the real
   * window is already spent by the time the speaker finishes. Hence both a long timeout and a
   * silent microphone are required, and the coalesce window is served in full afterwards.
   */
  function trackAsrInterimStall(text: string) {
    if (EFFECTIVE_INTERIM_STALL_COMMIT_MS <= 0) return;
    const trimmed = text.trim();
    if (trimmed.length < 2) {
      clearAsrInterimStall();
      return;
    }
    if (
      asrInterimStallTimer &&
      normalizeUserUtteranceKey(asrInterimStallText) === normalizeUserUtteranceKey(trimmed)
    ) {
      return;
    }

    if (asrInterimStallTimer) clearTimeout(asrInterimStallTimer);
    asrInterimStallText = trimmed;
    asrInterimStallChangedAt = Date.now();

    const commitIfSettled = () => {
      asrInterimStallTimer = null;
      const stalled = asrInterimStallText.trim();
      if (
        !stalled ||
        pendingAsrFinalText ||
        interviewDone ||
        endingInterview ||
        isTransitioning ||
        suppressAsrResults
      ) {
        return;
      }

      // Still audibly talking: the recognizer is behind, not finished. Keep waiting.
      if (Date.now() - lastUserAudioActivityAt < ASR_ACTIVE_SPEECH_HOLD_MS || isProviderSpeechHolding()) {
        asrInterimStallTimer = setTimeout(commitIfSettled, ASR_ACTIVE_SPEECH_HOLD_MS);
        return;
      }

      log.warn(
        `ASR interim stalled ${Date.now() - asrInterimStallChangedAt}ms without a definite while the mic was quiet — endpointing locally`,
      );
      schedulePendingAsrFinal(stalled, "interim stall");
    };

    asrInterimStallTimer = setTimeout(commitIfSettled, EFFECTIVE_INTERIM_STALL_COMMIT_MS);
  }

  function schedulePendingAsrFinal(text: string, reason: string) {
    const prev = pendingAsrFinalText;
    const unchanged =
      !!prev &&
      normalizeUserUtteranceKey(prev) === normalizeUserUtteranceKey(text);

    if (unchanged && pendingAsrFinalTimer) {
      log.debug(`ASR duplicate definite while pending: "${text.slice(0, 80)}"`);
      return;
    }

    // A new final ends any speech-start hold (and re-allows one), and new speech supersedes a [WAIT] nudge.
    clearSpeechStartHold();
    speechStartHoldUsed = false;
    clearWaitNudge();
    pendingAsrFinalText = text;
    pendingAsrFinalLastChangedAt = Date.now();
    if (!pendingAsrFinalStartedAt) {
      pendingAsrFinalStartedAt = pendingAsrFinalLastChangedAt;
    }
    sendAsrInterim(text);

    if (pendingAsrFinalTimer) {
      clearTimeout(pendingAsrFinalTimer);
    }
    const delay = pendingAsrFinalDelay(text);
    pendingAsrFinalTimer = setTimeout(() => {
      flushPendingAsrFinal("coalesced");
    }, delay);
    sendAsrPending(text, delay);

    log.info(
      `ASR final pending (${reason}, ${delay}ms): "${text.slice(0, 80)}"`,
    );
  }

  /**
   * Non-Seed: the provider heard the candidate start talking again while a final was waiting to be
   * committed. Pause the commit until the next final arrives (bounded by a safety hold). This is
   * never a barge-in signal: it carries no words and fires on any voice activity.
   */
  function handleProviderSpeechStart() {
    if (interviewDone || endingInterview || isTransitioning) return;
    // Voice activity alone (a cough, a breath, a chair) proves nothing: it never retracts an
    // in-flight turn (real words do, via the "candidate resumed" path) and only postpones a [WAIT]
    // nudge rather than cancelling it.
    if (waitNudgeTimer) armWaitNudge({ keepStart: true });
    if (!pendingAsrFinalText || !pendingAsrFinalTimer || speechStartHoldUsed) return;

    clearTimeout(pendingAsrFinalTimer);
    pendingAsrFinalTimer = null;
    pendingHeldForSpeechStart = true;
    speechStartHoldUsed = true;
    if (speechStartHoldTimer) clearTimeout(speechStartHoldTimer);
    speechStartHoldTimer = setTimeout(() => {
      speechStartHoldTimer = null;
      if (!pendingHeldForSpeechStart || !pendingAsrFinalText) return;
      pendingHeldForSpeechStart = false;
      // No final followed the speech start: serve the normal window from the last transcript
      // change rather than committing at once, which would cut off a candidate still mid-thought.
      if (pendingAsrFinalTimer) clearTimeout(pendingAsrFinalTimer);
      const delay = pendingAsrFinalDelay(pendingAsrFinalText);
      pendingAsrFinalTimer = setTimeout(() => {
        flushPendingAsrFinal("speech-start hold expired");
      }, delay);
      log.info(`ASR speech-start hold expired without a final — commit in ${delay}ms`);
    }, NON_SEED_SPEECH_START_MAX_HOLD_MS);
    log.info(`ASR speech start — holding pending final: "${pendingAsrFinalText.slice(0, 80)}"`);
  }

  /**
   * Non-Seed: take back the user turn the current response answers, because the candidate kept
   * talking before hearing the reply (or the model chose [WAIT]). The turn's text becomes the
   * pending prefix so it merges with what follows into one answer. Returns true when retracted.
   */
  function retractInflightUserTurn(
    reason: string,
    opts: { allowDuringTts?: boolean; armCommitTimer?: boolean } = {},
  ): boolean {
    const turn = inflightUserTurn;
    if (
      ASR_PROVIDER === "seed" ||
      !turn ||
      turn.abort.signal.aborted ||
      interviewDone ||
      endingInterview ||
      isTransitioning ||
      (turn.ttsStarted && !opts.allowDuringTts)
    ) {
      return false;
    }
    // Late in playback the reply was heard (often a real follow-up question the candidate is now
    // answering): keep it and the turn it answered.
    if (turn.ttsStarted && Date.now() - turn.ttsStartedAt > NON_SEED_EARLY_BARGE_IN_MS) return false;
    inflightUserTurn = null;
    turn.abort.abort();

    const last = questionTranscript[questionTranscript.length - 1];
    if (last?.role === "user" && last.text === turn.text) {
      questionTranscript.pop();
      userTurnsOnCurrentQ = Math.max(0, userTurnsOnCurrentQ - 1);
    }
    recentAcceptedUserFinals.splice(0, recentAcceptedUserFinals.length, ...turn.recentFinalsBefore);
    recentAgentResponses.splice(0, recentAgentResponses.length, ...turn.agentResponsesBefore);
    lastResponseWasCorrection = turn.correctionBefore;

    let prefix = turn.text.trim();
    const queued = queuedUserUtteranceWhileGenerating.trim();
    queuedUserUtteranceWhileGenerating = "";
    if (queued) prefix = combineAsrSessionText(prefix, queued, true);
    // A deferred final from this same ASR session is already part of the live uncommitted tail.
    const deferred = pendingUserUtteranceWhileSuppressed.trim();
    pendingUserUtteranceWhileSuppressed = "";
    const liveTail = asrSession.lastEmittedText.trim();
    if (
      deferred &&
      !normalizeUserUtteranceKey(liveTail).includes(normalizeUserUtteranceKey(deferred)) &&
      !looksLikeAssistantPlaybackEcho(deferred, questionTranscript)
    ) {
      prefix = combineAsrSessionText(prefix, deferred, true);
    }

    preserveAsrOnReopen = true;
    suppressAsrResults = false;
    pendingAsrFinalPrefix = prefix;
    const pendingText = pendingTextForSessionUpdate(liveTail);
    log.info(`Retracted user turn (${reason}) — merging with continued speech: "${pendingText.slice(0, 80)}"`);
    if (browserWs.readyState === WebSocket.OPEN) {
      browserWs.send(JSON.stringify({ type: "user_turn_retracted", text: turn.text }));
    }

    if (opts.armCommitTimer === false) {
      // Held without a timer: the next speech arms the commit, silence arms a nudge.
      if (pendingAsrFinalTimer) {
        clearTimeout(pendingAsrFinalTimer);
        pendingAsrFinalTimer = null;
      }
      clearSpeechStartHold();
      pendingAsrFinalText = pendingText;
      pendingAsrFinalStartedAt = Date.now();
      pendingAsrFinalLastChangedAt = pendingAsrFinalStartedAt;
      sendAsrInterim(pendingText);
    } else {
      schedulePendingAsrFinal(pendingText, `retracted turn (${reason})`);
    }
    return true;
  }

  /** After [WAIT]: if the candidate stays silent, commit the held fragment for one gentle prompt. */
  function armWaitNudge(opts: { keepStart?: boolean } = {}) {
    const startedAt = opts.keepStart && waitNudgeStartedAt ? waitNudgeStartedAt : Date.now();
    clearWaitNudge();
    waitNudgeStartedAt = startedAt;
    waitNudgeTimer = setTimeout(() => {
      waitNudgeTimer = null;
      if (interviewDone || endingInterview || isTransitioning) return;
      const text = pendingAsrFinalText.trim();
      // Speech resumed in the meantime: the normal commit path owns the turn now.
      if (!text || pendingAsrFinalTimer || pendingHeldForSpeechStart) {
        waitNudgeStartedAt = 0;
        return;
      }
      // Another response is in progress (e.g. typed chat): the held fragment still needs a way out.
      if (generatingResponse || ttsSpeaking) {
        armWaitNudge({ keepStart: true });
        return;
      }
      const waitedMs = Date.now() - startedAt;
      if (
        Date.now() - lastUserAudioActivityAt < ASR_ACTIVE_SPEECH_HOLD_MS &&
        waitedMs < NON_SEED_WAIT_NUDGE_MAX_MS
      ) {
        armWaitNudge({ keepStart: true });
        return;
      }
      clearPendingAsrFinal();
      log.info(`Candidate silent ${NON_SEED_WAIT_NUDGE_MS}ms after unfinished thought — nudging: "${text.slice(0, 80)}"`);
      if (browserWs.readyState === WebSocket.OPEN) {
        browserWs.send(JSON.stringify({ type: "asr_ended", ...ASR_TRANSCRIPT_METADATA, text }));
      }
      preserveAsrOnReopen = false;
      handleUserUtterance(text, { allowRecentReplay: true, nudge: true }).catch(log.error);
    }, NON_SEED_WAIT_NUDGE_MS);
  }

  function sendKeepAliveSilence() {
    if (!asrAlive || !asrWs || asrWs.readyState !== WebSocket.OPEN) return;
    // Silence frames spliced into live speech can split a provider utterance mid-sentence.
    if (ASR_PROVIDER !== "seed" && Date.now() - lastRealAudioForwardedAt < KEEPALIVE_SKIP_AFTER_AUDIO_MS) return;
    asrWs.sendAudio(Buffer.alloc(3200));
  }

  // ── TTS helpers ────────────────────────────────────────────────

  function cancelTts() {
    if (ttsAbortController) {
      ttsAbortController.abort();
      ttsAbortController = null;
    }
    ttsSpeaking = false;
  }

  /**
   * Speak text via TTS 2.0 API, streaming audio chunks to the browser.
   * Returns true if TTS completed without cancellation.
   */
  async function speakText(text: string): Promise<boolean> {
    cancelTts();

    const abortController = new AbortController();
    const utteranceId = randomUUID();
    ttsAbortController = abortController;
    ttsSpeaking = true;
    currentTtsText = text;

    const ttsOpts = getTtsOptions(ctx.language);
    const auth = getTtsAuth();

    // Interrupt any residual browser-side playback and notify TTS starting
    if (browserWs.readyState === WebSocket.OPEN) {
      browserWs.send(JSON.stringify({ type: "interrupt" }));
    }

    let completed = false;
    let totalAudioBytes = 0;
    let firstAudioSentAtMs = 0;
    let sentTranscriptText = false;
    const sendTranscriptTextOnce = () => {
      if (sentTranscriptText || browserWs.readyState !== WebSocket.OPEN) return;
      sentTranscriptText = true;
      browserWs.send(JSON.stringify({
        type: "tts_text",
        data: { text, utteranceId },
      }));
    };
    try {
      const ttsStream = TTS_PROVIDER === "sarvam"
        ? synthesizeSarvamSpeech(text, getSarvamTtsOptions(ctx.language), abortController.signal)
        : synthesizeSpeech(text, auth, ttsOpts, abortController.signal);
      for await (const event of ttsStream) {
        if (abortController.signal.aborted) break;
        if (browserWs.readyState !== WebSocket.OPEN) break;

        if (event.type === "audio" && event.audio) {
          sendTranscriptTextOnce();
          browserWs.send(event.audio, { binary: true });
          if (!firstAudioSentAtMs) firstAudioSentAtMs = Date.now();
          totalAudioBytes += event.audio.length;
        } else if (event.type === "sentence_start") {
          // The full response text is sent once the first audio chunk is ready.
        } else if (event.type === "sentence_end") {
          browserWs.send(JSON.stringify({ type: "tts_sentence_end", data: { text: event.text } }));
        } else if (event.type === "error") {
          log.error(`TTS error: ${event.error}`);
          break;
        } else if (event.type === "done") {
          completed = true;
        }
      }
    } catch (err) {
      if (!abortController.signal.aborted) {
        log.error("TTS streaming error:", err);
      }
    }

    if (completed && !abortController.signal.aborted && browserWs.readyState === WebSocket.OPEN) {
      sendTranscriptTextOnce();
      const elapsedSinceFirstAudioMs = firstAudioSentAtMs
        ? Date.now() - firstAudioSentAtMs
        : 0;
      const fallbackMs = playbackAckFallbackMs(
        totalAudioBytes,
        elapsedSinceFirstAudioMs,
      );

      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(fallbackTimer);
          abortController.signal.removeEventListener("abort", finish);
          if (pendingPlaybackAck?.utteranceId === utteranceId) {
            pendingPlaybackAck = null;
          }
          resolve();
        };
        const fallbackTimer = setTimeout(() => {
          log.warn(
            `Browser playback acknowledgement timed out after ${fallbackMs}ms (${utteranceId})`,
          );
          finish();
        }, fallbackMs);

        pendingPlaybackAck = { utteranceId, complete: finish };
        abortController.signal.addEventListener("abort", finish, { once: true });
        browserWs.send(JSON.stringify({ type: "tts_ended", utteranceId }));
      });
    }

    ttsSpeaking = false;
    if (ttsAbortController === abortController || !ttsAbortController) currentTtsText = "";
    if (ttsAbortController === abortController) {
      ttsAbortController = null;
    }

    return completed && !abortController.signal.aborted;
  }

  /**
   * Speak text and handle post-TTS actions (transitions, farewell, etc).
   * This replaces the old S2S SayHello + TTS_ENDED event handling.
   */
  async function speakAndHandle(text: string, options?: {
    trackInTranscript?: boolean;
    pendingTransition?: boolean;
    pendingPrevTransition?: boolean;
    pendingFarewell?: boolean;
    pendingFinalTimeout?: boolean;
  }): Promise<void> {
    const completed = await speakText(text);
    if (!completed) return;

    if (options?.trackInTranscript !== false) {
      questionTranscript.push({ role: "assistant", text });
      lastAssistantMessageWallClockMs = Date.now();
    }

    // Post-TTS actions
    if (options?.pendingFarewell) {
      endInterview();
      return;
    }

    if (options?.pendingFinalTimeout) {
      finalResponseTimeout = setTimeout(() => {
        if (!interviewDone && !awaitingFinalResponse) return;
        awaitingFinalResponse = false;
        if (finalResponseTimeout) {
          clearTimeout(finalResponseTimeout);
          finalResponseTimeout = null;
        }
        const farewell = buildFarewellSayHello(isZh);
        log.info("No final response after timeout, sending farewell");
        speakAndHandle(farewell, { pendingFarewell: true }).catch(log.error);
      }, 15_000);
    }

    if (options?.pendingTransition && !isTransitioning && !interviewDone) {
      const isLastQuestion = currentQuestionIndex >= sortedQuestions.length - 1;
      if (isLastQuestion) {
        log.info("TTS ended on last Q — waiting 15s for user response before wrap-up");
        pendingLastQuestionTimeout = setTimeout(() => {
          pendingLastQuestionTimeout = null;
          if (!isTransitioning && !interviewDone && !generatingResponse) {
            log.info("No user response on last Q — auto-wrapping up");
            handleTransition(true).catch(log.error);
          }
        }, 15_000);
      } else {
        log.info("TTS ended — triggering queued transition");
        handleTransition(true).catch(log.error);
      }
    }

    if (options?.pendingPrevTransition && !isTransitioning && !interviewDone && currentQuestionIndex > 0) {
      log.info("TTS ended — queuing PREV transition after audio flush delay");
      setTimeout(() => {
        handlePreviousTransition(true).catch(log.error);
      }, 1500);
    }
  }

  // ── Interview lifecycle ────────────────────────────────────────

  function endInterview() {
    if (interviewDone) return;
    interviewDone = true;
    clearPendingAsrFinal();
    awaitingFinalResponse = false;
    cancelTts();
    if (finalResponseTimeout) {
      clearTimeout(finalResponseTimeout);
      finalResponseTimeout = null;
    }
    if (pendingLastQuestionTimeout) {
      clearTimeout(pendingLastQuestionTimeout);
      pendingLastQuestionTimeout = null;
    }
    browserWs.send(JSON.stringify({ type: "interview_complete" }));
    log.info("Interview complete signal sent");
  }

  function queueFarewellAndEnd(reason: string) {
    if (interviewDone || endingInterview) return;
    endingInterview = true;

    awaitingFinalResponse = false;
    generatingResponse = false;
    clearPendingAsrFinal();
    cancelTts();

    if (finalResponseTimeout) {
      clearTimeout(finalResponseTimeout);
      finalResponseTimeout = null;
    }
    if (pendingLastQuestionTimeout) {
      clearTimeout(pendingLastQuestionTimeout);
      pendingLastQuestionTimeout = null;
    }

    // Summarizing is best-effort: `endingInterview` is already latched, so
    // throwing here would leave the participant with no farewell and the client
    // with no `interview_complete` — the session would hang as IN_PROGRESS.
    try {
      const summaryTarget = questionAwaitingSummary(
        sortedQuestions,
        currentQuestionIndex,
        questionTranscript.length,
      );
      if (summaryTarget) {
        const transcriptSnapshot = [...questionTranscript];
        summarizeQuestion(summaryTarget.text, transcriptSnapshot, isZh)
          .then((summary) => questionSummaries.push(summary))
          .catch(log.error);
      }
    } catch (err) {
      log.error("Failed to summarize the final question:", err);
    }

    const farewell = buildFarewellSayHello(isZh);
    log.info(reason);

    speakAndHandle(farewell, { pendingFarewell: true }).catch((err) => {
      log.error("Farewell TTS failed:", err);
      endInterview();
    });

    // Safety net
    setTimeout(() => {
      if (!interviewDone) {
        log.warn("Farewell TTS timed out after 10s — forcing interview end");
        endInterview();
      }
    }, 10_000);
  }

  // ── LLM-controlled response generator ─────────────────────────

  async function buildAgentContext(): Promise<AgentContext> {
    const previousContext = questionSummaries
      .map((s, i) => `Q${i + 1} (${sortedQuestions[i]?.text.slice(0, 50)}): ${s}`)
      .join("\n");

    const currentQ = sortedQuestions[currentQuestionIndex];
    const agentCtx: AgentContext = { memory: previousContext };

    if (currentQ.type === "CODING" && currentCodeContent) {
      agentCtx.codeContent = currentCodeContent;
      agentCtx.codeLanguage = currentCodeLanguage;
    }

    if (currentQ.type === "WHITEBOARD") {
      await requestFreshWhiteboardSnapshot("agent_context");

      if (whiteboardDirty && latestWhiteboardImage) {
        log.info(`Whiteboard vision: calling vision LLM (inline wait ${WHITEBOARD_VISION_INLINE_TIMEOUT_MS}ms)`);
        const visionPromise = describeWhiteboard(latestWhiteboardImage, isZh);
        const result = await Promise.race([
          visionPromise.then((desc) => ({ desc, timedOut: false })),
          new Promise<{ desc: string; timedOut: boolean }>((resolve) =>
            setTimeout(() => resolve({ desc: "", timedOut: true }), WHITEBOARD_VISION_INLINE_TIMEOUT_MS)
          ),
        ]);
        if (!result.timedOut && result.desc) {
          cachedWhiteboardDescription = result.desc;
          whiteboardDirty = false;
          log.info(`Whiteboard vision: description ready (${result.desc.length} chars)`);
        } else if (result.timedOut) {
          agentCtx.whiteboardLoading = true;
          pendingWhiteboardVision = true;
          log.info("Whiteboard vision: still running; deferring to two-phase follow-up");
          visionPromise.then((desc) => {
            if (desc) {
              cachedWhiteboardDescription = desc;
              whiteboardDirty = false;
              log.info(`Whiteboard vision: background description ready (${desc.length} chars)`);
            }
            pendingWhiteboardVision = false;
          }).catch(() => { pendingWhiteboardVision = false; });
        } else if (!result.timedOut && !result.desc) {
          agentCtx.whiteboardLoading = true;
          log.info("Whiteboard vision: returned empty (likely API error), treating as loading");
        }
      } else if (!latestWhiteboardImage) {
        log.info("Whiteboard: no image received from frontend yet");
      }

      if (cachedWhiteboardDescription) {
        agentCtx.whiteboardDescription = cachedWhiteboardDescription;
      }
    }

    if (lastResponseWasCorrection) {
      agentCtx.correctionGuard = isZh
        ? "\n**重要：你上一条回复要求受访者重新考虑或修改答案。他们还没有回应你的纠正。等待他们的回答，绝对不要加 [NEXT]。**\n"
        : "\n**IMPORTANT: Your last response asked the participant to reconsider or revise their answer. They have NOT yet responded to your correction. Wait for their answer. Do NOT add [NEXT] under any circumstances.**\n";
    }

    if (recentAgentResponses.length >= 2) {
      const last = recentAgentResponses[recentAgentResponses.length - 1];
      const prev = recentAgentResponses[recentAgentResponses.length - 2];
      if (last && prev && isSimilarResponse(last, prev)) {
        agentCtx.antiRepetition = isZh
          ? `\n**重要：你上面的回复已经重复了（"${last.slice(0, 40)}..."）。你必须用完全不同的方式回应。仔细阅读受访者最后一句话，如果他们在问你问题，请直接回答。不要再说类似的话。不要像结束整场访谈那样告别（除非当前已是最后一题且流程要求收尾）。**\n`
          : `\n**IMPORTANT: Your previous responses have been repetitive ("${last.slice(0, 40)}..."). You MUST respond differently. Read the participant's last message carefully — if they are asking you a question, answer it directly. Do NOT repeat similar phrasing. Do NOT speak as if the entire interview is ending (unless this is truly the final wrap-up for the last question).**\n`;
        log.info("Anti-repetition guard activated");
      }
    }

    return agentCtx;
  }

  function abortedResponseError(): Error {
    const err = new Error("Response generation aborted");
    err.name = "AbortError";
    return err;
  }

  function getMaxTokensForQuestion(type: string): number {
    switch (type) {
      case "CODING":
      case "WHITEBOARD":
      case "RESEARCH":
        return 250;
      case "SINGLE_CHOICE":
      case "MULTIPLE_CHOICE":
        return 200;
      default:
        return 150;
    }
  }

  async function generateControlledResponse(opts?: {
    forceSkip?: boolean;
    /** Aborts the LLM request when the candidate resumes before the reply is spoken. */
    signal?: AbortSignal;
    /** One gentle prompt after the candidate went silent mid-thought (non-Seed). */
    nudge?: boolean;
    /** The turn can be retracted, so a [WAIT] reply has somewhere to go (non-Seed). */
    allowWait?: boolean;
  }): Promise<string> {
    const forceSkip = opts?.forceSkip ?? false;
    const nudge = ASR_PROVIDER !== "seed" && !!opts?.nudge;
    const waitToken = ASR_PROVIDER !== "seed" && !nudge && !forceSkip && !!opts?.allowWait ? WAIT_TOKEN : undefined;
    const currentQ = sortedQuestions[currentQuestionIndex];
    const history = PROMPTS.formatHistory(questionTranscript, isZh);
    const agentCtx = await buildAgentContext();
    if (opts?.signal?.aborted) throw abortedResponseError();
    const latestAnsweredExchange = getLatestAnsweredExchange();

    const qOpts = currentQ.options as { options: string[]; allowMultiple?: boolean } | null | undefined;
    let choiceInstruction = "";
    if (currentQ.type === "SINGLE_CHOICE" && qOpts?.options?.length) {
      const labels = qOpts.options.map((o, i) => `${String.fromCharCode(65 + i)}. ${o}`).join(", ");
      choiceInstruction = bt(isZh, PROMPTS.choiceInstruction.singleChoice(labels));
    } else if (currentQ.type === "MULTIPLE_CHOICE" && qOpts?.options?.length) {
      const labels = qOpts.options.map((o, i) => `${String.fromCharCode(65 + i)}. ${o}`).join(", ");
      choiceInstruction = bt(isZh, PROMPTS.choiceInstruction.multipleChoice(labels));
    } else if (currentQ.type === "CODING") {
      choiceInstruction = bt(isZh, PROMPTS.choiceInstruction.coding(NEXT_TOKEN, PREV_TOKEN, waitToken));
    } else if (currentQ.type === "WHITEBOARD") {
      choiceInstruction = bt(isZh, PROMPTS.choiceInstruction.whiteboard(NEXT_TOKEN, PREV_TOKEN, waitToken));
    } else if (currentQ.type === "RESEARCH") {
      choiceInstruction = bt(isZh, PROMPTS.choiceInstruction.research(NEXT_TOKEN, PREV_TOKEN));
    }

    const effectiveMaxFollowUps = maxFollowUpsForDepth(ctx.followUpDepth, currentQ.type);
    const followUpsDone = countFollowUpsSpent({
      transcript: questionTranscript,
      userTurns: userTurnsOnCurrentQ,
      ignoreAcknowledgements: ASR_PROVIDER !== "seed",
    });
    const turnsLeft = effectiveMaxFollowUps - followUpsDone;
    const hasAnswered = hasAnsweredCurrentQuestion({
      transcript: questionTranscript,
      userTurns: userTurnsOnCurrentQ,
      isZh,
    });
    let followUpInstruction: string;
    const isCodingOrWhiteboard = currentQ.type === "CODING" || currentQ.type === "WHITEBOARD";

    const followBudgetCtx = {
      isLastQuestion: currentQuestionIndex >= sortedQuestions.length - 1,
    };

    if (forceSkip) {
      followUpInstruction = bt(isZh, PROMPTS.followUp.skipOverride(NEXT_TOKEN, followBudgetCtx));
      choiceInstruction = "";
    } else if (nudge) {
      followUpInstruction = bt(isZh, PROMPTS.followUp.nudge(NEXT_TOKEN));
    } else if (lastResponseWasCorrection) {
      followUpInstruction = isZh
        ? `等待受访者回应你的纠正。不要加 ${NEXT_TOKEN}。`
        : `Wait for the participant to respond to your correction. Do NOT add ${NEXT_TOKEN}.`;
    } else if (isCodingOrWhiteboard) {
      followUpInstruction = bt(isZh, PROMPTS.followUp.codingWb(NEXT_TOKEN));
    } else if (turnsLeft <= 0 && !hasAnswered) {
      followUpInstruction = bt(isZh, PROMPTS.followUp.awaitingAnswer(NEXT_TOKEN));
    } else if (turnsLeft <= -1) {
      followUpInstruction = bt(isZh, PROMPTS.followUp.pastLimit(NEXT_TOKEN, followBudgetCtx));
    } else if (turnsLeft <= 0) {
      followUpInstruction = bt(isZh, PROMPTS.followUp.atLimit(NEXT_TOKEN, followBudgetCtx));
    } else if (turnsLeft === 1) {
      followUpInstruction = bt(isZh, PROMPTS.followUp.oneLeft(NEXT_TOKEN, followBudgetCtx));
    } else {
      followUpInstruction = bt(isZh, PROMPTS.followUp.remaining(turnsLeft, NEXT_TOKEN, followBudgetCtx));
    }
    const mustAdvanceForFollowUpLimit =
      !forceSkip &&
      !nudge &&
      !lastResponseWasCorrection &&
      !isCodingOrWhiteboard &&
      hasAnswered &&
      turnsLeft <= 0;

    const promptParams = {
      aiName: ctx.aiName,
      title: ctx.title,
      qNum: currentQuestionIndex + 1,
      totalQs: sortedQuestions.length,
      qText: currentQ.text,
      qDescription: currentQ.description,
      qType: currentQ.type,
      choiceInstruction,
      history,
      followUpInstruction,
      nextToken: NEXT_TOKEN,
      prevToken: PREV_TOKEN,
      userTurns: userTurnsOnCurrentQ,
      previousContext: agentCtx.memory || undefined,
      codeContent: agentCtx.codeContent,
      codeLanguage: agentCtx.codeLanguage,
      whiteboardDescription: agentCtx.whiteboardDescription,
      whiteboardLoading: agentCtx.whiteboardLoading,
      correctionGuard: agentCtx.correctionGuard,
      antiRepetition: agentCtx.antiRepetition,
      recentInterviewerResponses: recentAgentResponses.slice(-3),
      latestInterviewerPrompt: latestAnsweredExchange?.interviewer,
      latestParticipantAnswer: latestAnsweredExchange?.participant,
      // Hindi interviews get HINDI_RESPONSE_RULE instead of an English/Chinese lock.
      forceLanguage: isHindiLanguage(ctx.language) ? undefined
        : userLangSamples.length > 0 ? (isZh ? "zh" : "en") : undefined,
      isLastQuestion: followBudgetCtx.isLastQuestion,
      waitToken,
    };

    const basePrompt = bt(isZh, isCodingOrWhiteboard
      ? PROMPTS.response.codingWb(promptParams)
      : PROMPTS.response.normal(promptParams));
    const prompt = isHindiLanguage(ctx.language) ? `${basePrompt}\n\n${HINDI_RESPONSE_RULE}` : basePrompt;

    const maxTokens = getMaxTokensForQuestion(currentQ.type);
    const startMs = Date.now();
    let response = await callRelayLLM(prompt, maxTokens, opts?.signal);
    // A reply nobody will hear must not touch correction / repetition state.
    if (opts?.signal?.aborted) throw abortedResponseError();

    response = response.replace(/^(追问型|结束型|FOLLOW[- ]?UP|WRAP[- ]?UP)\s*[:：]\s*/i, "").trim();

    const turnBudgetFinalized = finalizeTurnBudgetResponse({
      response,
      nextToken: NEXT_TOKEN,
      mustAdvance: mustAdvanceForFollowUpLimit,
      keepsConversationOpen: replyKeepsConversationOpen(
        response.replace(NEXT_TOKEN, "").replace(PREV_TOKEN, "").trim(),
        isZh,
      ),
      transitionResponse: isZh ? "好的，谢谢你的分享。" : "Thanks for sharing.",
    });
    if (turnBudgetFinalized.changed) {
      log.info("Forced [NEXT] — follow-up limit reached");
      response = turnBudgetFinalized.response;
    }

    if (!forceSkip) {
      if (
        !mustAdvanceForFollowUpLimit &&
        response.includes(NEXT_TOKEN) &&
        replyKeepsConversationOpen(response.replace(NEXT_TOKEN, ""), isZh)
      ) {
        log.info("Stripped [NEXT] — response still invites a participant reply");
        response = response.replace(NEXT_TOKEN, "").trim();
      }

      if (response.includes(NEXT_TOKEN) && userTurnsOnCurrentQ === 0) {
        log.info("Stripped [NEXT] — no user response on this question yet");
        response = response.replace(NEXT_TOKEN, "").trim();
      }

      if (response.includes(NEXT_TOKEN) && lastResponseWasCorrection) {
        log.info("Stripped [NEXT] — awaiting response to correction");
        response = response.replace(NEXT_TOKEN, "").trim();
      }
    }

    if (ASR_PROVIDER !== "seed" && !waitToken && response.includes(WAIT_TOKEN)) {
      // [WAIT] is only offered on an ordinary turn; a nudge or skip must say something.
      response = response.replace(WAIT_TOKEN, "").trim();
    }
    if (ASR_PROVIDER !== "seed" && !forceSkip && response.includes(NEXT_TOKEN)) {
      const latestUserText = [...questionTranscript].reverse().find((e) => e.role === "user")?.text ?? "";
      const tail = classifyAsrTurnTail(latestUserText);
      if (tail === "incomplete" || tail === "filler_only") {
        // Once per question at most: a second unfinished-sounding answer at the limit advances, so a
        // misjudged tail cannot stall the question.
        if (turnBudgetFinalized.changed && waitToken && forcedNextDeferredForQuestion !== currentQuestionIndex) {
          log.info(`Forced [NEXT] replaced by [WAIT] — latest user text is ${tail}`);
          forcedNextDeferredForQuestion = currentQuestionIndex;
          response = WAIT_TOKEN;
        } else if (turnBudgetFinalized.changed) {
          log.info(`Keeping forced [NEXT] — already waited once on this question (latest user text is ${tail})`);
        } else {
          log.info(`Stripped [NEXT] — latest user text is ${tail}`);
          response = response.replace(NEXT_TOKEN, "").trim();
        }
      }
    }

    if (forceSkip && !response.includes(NEXT_TOKEN)) {
      log.info("Force-adding [NEXT] — user explicitly asked to skip");
      response = response.trimEnd() + " " + NEXT_TOKEN;
    }

    lastResponseWasCorrection = isCorrection(response, isZh);
    if (lastResponseWasCorrection) {
      log.info("Response detected as correction — will guard next turn");
    }

    const spokenResponse = response.replace(NEXT_TOKEN, "").replace(PREV_TOKEN, "").trim();
    if (spokenResponse && !(waitToken && response.includes(WAIT_TOKEN))) {
      recentAgentResponses.push(spokenResponse);
      if (recentAgentResponses.length > 5) recentAgentResponses.shift();
    }

    log.info(`Response LLM (${Date.now() - startMs}ms, ${maxTokens}tok, turn ${userTurnsOnCurrentQ}, follow-ups ${followUpsDone}/${effectiveMaxFollowUps}): "${response.slice(0, 100)}..."`);
    return response;
  }

  // ── Two-phase whiteboard follow-up ─────────────────────────────

  function scheduleWhiteboardFollowUp() {
    const pollInterval = 300;
    const maxWait = WHITEBOARD_VISION_FOLLOW_UP_MAX_WAIT_MS;
    let waited = 0;

    const poll = () => {
      if (isTransitioning || interviewDone || browserWs.readyState !== WebSocket.OPEN) return;

      if (!pendingWhiteboardVision && cachedWhiteboardDescription) {
        log.info("Whiteboard vision ready — sending follow-up response");
        generatingResponse = true;
        generateControlledResponse()
          .then((followUp) => {
            generatingResponse = false;
            if (!followUp || browserWs.readyState !== WebSocket.OPEN) return;
            const spokenFollowUp = followUp.replace(NEXT_TOKEN, "").replace(PREV_TOKEN, "").trim();
            if (spokenFollowUp) {
              log.info("Sent whiteboard follow-up via TTS");
              speakAndHandle(spokenFollowUp).catch(log.error);
            }
          })
          .catch((err) => {
            log.error("Whiteboard follow-up failed:", err);
            generatingResponse = false;
          });
        return;
      }

      waited += pollInterval;
      if (waited < maxWait) {
        setTimeout(poll, pollInterval);
      } else {
        log.info("Whiteboard vision timed out — no follow-up sent");
      }
    };

    setTimeout(poll, pollInterval);
  }

  // ── Transition handler ──────────────────────────────────────────

  function sendTransitionCancelled(direction: "next" | "previous") {
    if (browserWs.readyState !== WebSocket.OPEN) return;
    browserWs.send(JSON.stringify({
      type: "transition_cancelled",
      direction,
      questionIndex: currentQuestionIndex,
      totalQuestions: sortedQuestions.length,
    }));
  }

  function queueManualTransition(direction: "next" | "previous") {
    pendingManualTransitionDirection = direction;
    cancelTts();
    if (browserWs.readyState === WebSocket.OPEN) {
      browserWs.send(JSON.stringify({ type: "transitioning", auto: false, direction }));
    }
    log.info(`Manual ${direction} requested during active transition — queued`);
  }

  function runQueuedManualTransition(): boolean {
    const direction = pendingManualTransitionDirection;
    if (!direction || interviewDone) return false;

    pendingManualTransitionDirection = null;
    isTransitioning = false;

    if (direction === "previous") {
      handlePreviousTransition(false).catch(log.error);
    } else {
      handleTransition(false).catch(log.error);
    }
    return true;
  }

  async function handleTransition(auto = false) {
    if (interviewDone) return;
    if (isTransitioning) {
      if (!auto) queueManualTransition("next");
      return;
    }
    // Past the last question the index already sits one beyond the end while the
    // wrap-up is answered. There is nothing to advance to, and incrementing
    // again would walk further out of bounds.
    if (currentQuestionIndex >= sortedQuestions.length) {
      queueFarewellAndEnd("Advance requested after the final question");
      return;
    }
    const transitionId = ++transitionGeneration;
    isTransitioning = true;
    clearPendingAsrFinal();

    suppressAsrResults = true;
    disconnectAsr();
    cancelTts();
    generatingResponse = false;

    try {
      browserWs.send(JSON.stringify({ type: "transitioning", auto, direction: "next" }));

      const currentQ = sortedQuestions[currentQuestionIndex];
      const transcriptSnapshot = [...questionTranscript];
      questionTranscript = [];
      userTurnsOnCurrentQ = 0;
      lastResponseWasCorrection = false;
      cachedWhiteboardDescription = "";
      whiteboardDirty = !!latestWhiteboardImage;
      recentAgentResponses.length = 0;
      if (pendingLastQuestionTimeout) {
        clearTimeout(pendingLastQuestionTimeout);
        pendingLastQuestionTimeout = null;
      }

      currentQuestionIndex++;

      if (currentQuestionIndex < sortedQuestions.length) {
        const summary = transcriptSnapshot.length > 0
          ? await summarizeQuestion(currentQ.text, transcriptSnapshot, isZh)
          : "";
        questionSummaries.push(summary);

        const nextQ = sortedQuestions[currentQuestionIndex];
        const transition = buildTransitionSayHello(currentQuestionIndex, nextQ, isZh);

        browserWs.send(
          JSON.stringify({
            type: "question_change",
            questionIndex: currentQuestionIndex,
            totalQuestions: sortedQuestions.length,
            auto,
          })
        );

        log.info(`→ Q${currentQuestionIndex + 1}/${sortedQuestions.length}: ${nextQ.text.slice(0, 60)}...`);

        await speakAndHandle(transition, { trackInTranscript: false });
      } else {
        if (transcriptSnapshot.length > 0) {
          const lastSummary = await summarizeQuestion(currentQ.text, transcriptSnapshot, isZh);
          questionSummaries.push(lastSummary);
        }

        if (auto) {
          await new Promise(resolve => setTimeout(resolve, 2000));
          if (interviewDone) return;
        }

        awaitingFinalResponse = true;
        const wrapUp = buildWrapUpSayHello(isZh);

        log.info("All questions covered, awaiting final response");
        await speakAndHandle(wrapUp, { pendingFinalTimeout: true });
      }
    } catch (err) {
      log.error("Transition error:", err);
    } finally {
      if (transitionGeneration !== transitionId) return;
      if (runQueuedManualTransition()) return;
      isTransitioning = false;
      if (!interviewDone && browserWs.readyState === WebSocket.OPEN) {
        reopenAsr().catch(log.error);
      }
    }
  }

  // ── Previous-question transition handler ───────────────────────

  async function handlePreviousTransition(auto = false) {
    if (interviewDone) return;
    if (currentQuestionIndex <= 0) {
      if (!auto) sendTransitionCancelled("previous");
      return;
    }
    if (isTransitioning) {
      if (!auto) queueManualTransition("previous");
      return;
    }
    const transitionId = ++transitionGeneration;
    isTransitioning = true;
    clearPendingAsrFinal();

    suppressAsrResults = true;
    disconnectAsr();
    cancelTts();
    generatingResponse = false;

    try {
      browserWs.send(JSON.stringify({ type: "transitioning", auto, direction: "previous" }));

      const transcriptSnapshot = [...questionTranscript];
      questionTranscript = [];
      userTurnsOnCurrentQ = 0;
      lastResponseWasCorrection = false;
      cachedWhiteboardDescription = "";
      whiteboardDirty = !!latestWhiteboardImage;
      recentAgentResponses.length = 0;
      if (pendingLastQuestionTimeout) {
        clearTimeout(pendingLastQuestionTimeout);
        pendingLastQuestionTimeout = null;
      }

      // Absent when going back from the wrap-up window, where the transcript is
      // the closing exchange rather than an answer to a scripted question.
      const summaryTarget = questionAwaitingSummary(
        sortedQuestions,
        currentQuestionIndex,
        transcriptSnapshot.length,
      );
      if (summaryTarget) {
        const summary = await summarizeQuestion(summaryTarget.text, transcriptSnapshot, isZh);
        questionSummaries.push(summary);
      }

      currentQuestionIndex--;

      const prevQ = sortedQuestions[currentQuestionIndex];
      const transition = buildReturnSayHello(currentQuestionIndex, prevQ, isZh);

      browserWs.send(
        JSON.stringify({
          type: "question_change",
          questionIndex: currentQuestionIndex,
          totalQuestions: sortedQuestions.length,
          auto: false,
        })
      );

      log.info(`← Q${currentQuestionIndex + 1}/${sortedQuestions.length} (back): ${prevQ.text.slice(0, 60)}...`);

      await speakAndHandle(transition, { trackInTranscript: false });
    } catch (err) {
      log.error("Previous transition error:", err);
    } finally {
      if (transitionGeneration !== transitionId) return;
      if (runQueuedManualTransition()) return;
      isTransitioning = false;
      if (!interviewDone && browserWs.readyState === WebSocket.OPEN) {
        reopenAsr().catch(log.error);
      }
    }
  }

  // ── Handle completed user utterance ────────────────────────────

  function normalizeUserUtteranceKey(text: string): string {
    return text.replace(/\s+/g, " ").trim().toLowerCase();
  }

  /**
   * Volcengine sometimes emits a second definite for the same utterance while ASR results are
   * suppressed (or two finals race before generatingResponse is set). If we already stored this
   * user line and an assistant reply followed, skip — otherwise the flush/queue paths call
   * handleUserUtterance again and the agent speaks twice.
   */
  function isDuplicateUserFinal(userText: string): boolean {
    const key = normalizeUserUtteranceKey(userText);
    if (!key) return false;

    let lastUserIdx = -1;
    for (let i = questionTranscript.length - 1; i >= 0; i--) {
      if (questionTranscript[i].role === "user") {
        lastUserIdx = i;
        break;
      }
    }
    if (lastUserIdx >= 0 && lastUserIdx !== questionTranscript.length - 1) {
      const hasAssistantAfter = questionTranscript.slice(lastUserIdx + 1).some(e => e.role === "assistant");

      if (hasAssistantAfter) {
        const lastUserText = questionTranscript[lastUserIdx].text;
        if (shouldSuppressAnsweredAsrFinal(lastUserText, userText)) {
          const merged = mergeAsrSegments(lastUserText, userText);
          if (normalizeUserUtteranceKey(merged).length > normalizeUserUtteranceKey(lastUserText).length) {
            questionTranscript[lastUserIdx] = { role: "user", text: merged };
            rememberAcceptedUserFinal(merged);
          }
          return true;
        }
      }
    }

    return shouldSuppressRecentUserFinalReplay(userText);
  }

  function isReplayOfPendingUserTurn(userText: string): boolean {
    const lastEntry = questionTranscript[questionTranscript.length - 1];
    if (lastEntry?.role !== "user") return false;
    if (!isAsrRollingRevision(lastEntry.text, userText)) return false;

    const merged = mergeAsrSegments(lastEntry.text, userText);
    if (normalizeUserUtteranceKey(merged).length > normalizeUserUtteranceKey(lastEntry.text).length) {
      questionTranscript[questionTranscript.length - 1] = { role: "user", text: merged };
      rememberAcceptedUserFinal(merged);
    }
    return true;
  }

  function isSameAsPendingUserTurn(userText: string): boolean {
    const lastEntry = questionTranscript[questionTranscript.length - 1];
    return (
      lastEntry?.role === "user" &&
      normalizeUserUtteranceKey(lastEntry.text) === normalizeUserUtteranceKey(userText)
    );
  }

  function shouldIgnoreAsrInterimReplay(userText: string): boolean {
    return isDuplicateUserFinal(userText);
  }

  function getLatestAnsweredExchange(): { interviewer: string; participant: string } | null {
    const lastEntry = questionTranscript[questionTranscript.length - 1];
    if (lastEntry?.role !== "user") return null;

    for (let i = questionTranscript.length - 2; i >= 0; i--) {
      const entry = questionTranscript[i];
      if (entry.role === "assistant" && entry.text.trim()) {
        return {
          interviewer: entry.text.trim(),
          participant: lastEntry.text.trim(),
        };
      }
    }

    return null;
  }

  async function handleUserUtterance(
    userText: string,
    options?: {
      allowRecentReplay?: boolean;
      /** Generate one gentle prompt for a fragment the candidate trailed off on (non-Seed). */
      nudge?: boolean;
      /** Typed chat input is final as sent; never retract it into later speech. */
      retractable?: boolean;
    },
  ) {
    if (!userText || isTransitioning || interviewDone) return;

    // Fast-path commands work even during TTS/response generation
    if (isUserEndRequest(userText)) {
      queueFarewellAndEnd(`Explicit interview end request: "${userText.slice(0, 80)}"`);
      return;
    }
    if (isFastPrevRequest(userText) || isUserPrevRequest(userText)) {
      log.info("Fast-path: previous question request");
      handlePreviousTransition().catch(log.error);
      return;
    }
    if (isFastNextRequest(userText)) {
      log.info("Fast-path: next question request");
      handleTransition().catch(log.error);
      return;
    }

    const retryingPendingUserTurnCandidate = isSameAsPendingUserTurn(userText);
    if (
      !options?.allowRecentReplay &&
      !retryingPendingUserTurnCandidate &&
      isDuplicateUserFinal(userText)
    ) {
      log.info(
        `Skipping duplicate USER final (reply already recorded): "${userText.slice(0, 72)}..."`,
      );
      return;
    }

    // A second final can arrive while we're still in handleUserUtterance (LLM/TTS).
    // The client has already received asr_ended — queue and run after this cycle finishes.
    if (generatingResponse) {
      const duplicateWhileGenerating =
        isReplayOfPendingUserTurn(userText) ||
        (!options?.allowRecentReplay && isDuplicateUserFinal(userText));
      if (duplicateWhileGenerating) {
        log.info(
          `Skipping duplicate USER final while response is generating: "${userText.slice(0, 72)}..."`,
        );
        return;
      }
      queuedUserUtteranceWhileGenerating = userText;
      log.info(`Queueing user utterance until current response cycle completes: "${userText.slice(0, 60)}"`);
      return;
    }

    generatingResponse = true;
    if (browserWs.readyState === WebSocket.OPEN) {
      browserWs.send(JSON.stringify({ type: "response_started" }));
    }
    try {
      // User often finishes a phrase right as greeting/answer TTS is still
      // flagged active (barge-in + ASR final ordering). Dropping here leaves
      // the client stuck in isProcessing with no reply — cancel TTS and process.
      if (ttsSpeaking) {
        log.info(`User utterance during TTS — cancelling playback and processing: "${userText.slice(0, 60)}"`);
        cancelTts();
        if (browserWs.readyState === WebSocket.OPEN) {
          browserWs.send(JSON.stringify({ type: "interrupt" }));
        }
      }

      updateUserLanguage(userText);
      const retryingPendingUserTurn = retryingPendingUserTurnCandidate;
      const recentFinalsBefore = recentAcceptedUserFinals.map((entry) => ({ ...entry }));
      const correctionBefore = lastResponseWasCorrection;
      if (retryingPendingUserTurn) {
        log.info(`Retrying response for pending USER final: "${userText.slice(0, 72)}..."`);
      } else {
        rememberAcceptedUserFinal(userText);
        questionTranscript.push({ role: "user", text: userText });
        userTurnsOnCurrentQ++;
      }
      lastResponseWasCorrection = false;

      if (pendingLastQuestionTimeout) {
        clearTimeout(pendingLastQuestionTimeout);
        pendingLastQuestionTimeout = null;
        log.info("User spoke — cancelled pending last-Q transition");
      }

      if (awaitingFinalResponse) {
        awaitingFinalResponse = false;
        if (finalResponseTimeout) {
          clearTimeout(finalResponseTimeout);
          finalResponseTimeout = null;
        }
        const farewell = buildFarewellSayHello(isZh);
        log.info("Final response received, sending farewell");
        await speakAndHandle(farewell, { pendingFarewell: true });
        return;
      }

      const userWantsSkip = isUserSkipRequest(userText, { legacyPatterns: ASR_PROVIDER === "seed" });
      if (userWantsSkip) log.info(`User skip intent detected: "${userText.slice(0, 80)}"`);

      // Suppress ASR result processing during the response cycle.
      // ASR stays alive for barge-in detection; reconnected in finally block.
      suppressAsrResults = true;

      cancelTts();
      if (browserWs.readyState === WebSocket.OPEN) {
        browserWs.send(JSON.stringify({ type: "interrupt" }));
      }

      const responseAbort = new AbortController();
      const turnRecord = ASR_PROVIDER !== "seed" && !retryingPendingUserTurn && options?.retractable !== false
        ? {
          text: userText,
          abort: responseAbort,
          ttsStarted: false,
          ttsStartedAt: 0,
          recentFinalsBefore,
          agentResponsesBefore: [...recentAgentResponses],
          correctionBefore,
        }
        : null;
      inflightUserTurn = turnRecord;

      try {
        const response = await generateControlledResponse({
          forceSkip: userWantsSkip,
          signal: responseAbort.signal,
          nudge: options?.nudge,
          allowWait: turnRecord !== null,
        });

        // The candidate resumed while this was generating: their turn was merged back into the
        // pending speech, so this reply answers a fragment and must not be spoken.
        if (responseAbort.signal.aborted) return;
        if (!response || browserWs.readyState !== WebSocket.OPEN) return;

        if (ASR_PROVIDER !== "seed" && response.includes(WAIT_TOKEN)) {
          log.info(`Model chose [WAIT] — candidate not finished: "${userText.slice(0, 80)}"`);
          // [WAIT] is only offered when turnRecord exists (allowWait), so the turn can be taken back.
          const retracted = retractInflightUserTurn("[WAIT]", { armCommitTimer: false });
          const qType = sortedQuestions[currentQuestionIndex]?.type;
          // Coding/whiteboard candidates work in silence; never nag them after a pause.
          if (retracted && qType !== "CODING" && qType !== "WHITEBOARD") armWaitNudge();
          return;
        }

        let shouldTransition = response.includes(NEXT_TOKEN);
        let shouldGoPrev = response.includes(PREV_TOKEN);
        const spokenText = response.replace(NEXT_TOKEN, "").replace(PREV_TOKEN, "").trim();

        if (!shouldTransition && !shouldGoPrev && userTurnsOnCurrentQ > 0
            && hasImplicitTransition(spokenText) && !replyKeepsConversationOpen(spokenText, isZh)) {
          shouldTransition = true;
          log.info("Implicit transition detected in response text");
        }

        if (!shouldGoPrev && !shouldTransition && hasImplicitPrevTransition(spokenText)) {
          shouldGoPrev = true;
          log.info("Implicit PREV transition detected in response text");
        }

        if (
          shouldTransition &&
          !userWantsSkip &&
          replyKeepsConversationOpen(spokenText, isZh)
        ) {
          shouldTransition = false;
          log.info("Stripped transition — spoken response still invites a reply");
        }

        const currentType = sortedQuestions[currentQuestionIndex]?.type;
        if (shouldTransition && !userWantsSkip && (currentType === "CODING" || currentType === "WHITEBOARD")) {
          if (spokenText.length > 80) {
            shouldTransition = false;
            log.info(`Stripped transition — coding/wb response too long (${spokenText.length} chars)`);
          }
        }

        if (spokenText) {
          log.info("Sent controlled response via TTS");
          if (turnRecord && inflightUserTurn === turnRecord) {
            turnRecord.ttsStarted = true;
            turnRecord.ttsStartedAt = Date.now();
          }
          await speakAndHandle(spokenText, {
            pendingTransition: shouldTransition,
            pendingPrevTransition: shouldGoPrev && currentQuestionIndex > 0,
          });
        } else if (shouldGoPrev && currentQuestionIndex > 0) {
          handlePreviousTransition().catch(log.error);
        } else if (shouldTransition) {
          handleTransition(true).catch(log.error);
        }

        if (pendingWhiteboardVision && !shouldTransition && !shouldGoPrev) {
          scheduleWhiteboardFollowUp();
        }
      } catch (err) {
        if (responseAbort.signal.aborted || (err as { name?: string } | null)?.name === "AbortError") {
          log.info("Response generation aborted — candidate resumed speaking");
        } else {
          log.error("Response generation failed:", err);
        }
      } finally {
        if (inflightUserTurn === turnRecord) inflightUserTurn = null;
        generatingResponse = false;
        if (
          !interviewDone &&
          !isTransitioning &&
          browserWs.readyState === WebSocket.OPEN
        ) {
          try {
            await reopenAsr();
            const followUp = queuedUserUtteranceWhileGenerating.trim();
            queuedUserUtteranceWhileGenerating = "";
            if (followUp && !isDuplicateUserFinal(followUp)) {
              await handleUserUtterance(followUp);
            } else if (followUp) {
              log.info(
                `Skipping queued user utterance — duplicate of answered turn: "${followUp.slice(0, 60)}..."`,
              );
            }
          } catch (err) {
            log.error("Post-response reopen/drain failed:", err);
          }
        }
      }
    } finally {
      generatingResponse = false;
    }
  }

  // ── Connect ASR ────────────────────────────────────────────────

  let asrIntentionalClose = false;

  /** Gracefully close the current ASR session (send end-of-stream). */
  function disconnectAsr() {
    asrConnectGeneration++;
    preserveAsrOnReopen = false;
    asrIntentionalClose = true;
    clearPendingAsrFinal();
    clearHeldBargeInInterim();
    asrRotationPending = false;
    pendingAsrRotationAudio.length = 0;
    if (keepAliveInterval) {
      clearInterval(keepAliveInterval);
      keepAliveInterval = null;
    }
    if (asrWs && asrWs.readyState === WebSocket.OPEN && asrAlive) {
      try {
        asrWs.finish();
      } catch { /* ignore */ }
    }
    if (asrWs) {
      asrWs.removeAllListeners();
      try { asrWs.close(); } catch { /* ignore */ }
    }
    asrWs = null;
    asrAlive = false;
    asrSessionFirstSpeechAt = 0;
    log.info("ASR disconnected (intentional)");
  }

  /**
   * Non-Seed: a final deferred during suppression belongs to the speech being finalized now, not to
   * a later turn of its own. Fold it into the pending prefix unless the live transcript has it.
   */
  function mergeDeferredUtteranceIntoPending() {
    const deferred = pendingUserUtteranceWhileSuppressed.trim();
    pendingUserUtteranceWhileSuppressed = "";
    if (!deferred) return;
    const deferredKey = normalizeUserUtteranceKey(deferred);
    const liveTail = asrSession.lastEmittedText.trim();
    if (
      normalizeUserUtteranceKey(liveTail).includes(deferredKey) ||
      normalizeUserUtteranceKey(pendingAsrFinalText).includes(deferredKey) ||
      looksLikeAssistantPlaybackEcho(deferred, questionTranscript) ||
      isDuplicateUserFinal(deferred)
    ) {
      return;
    }
    pendingAsrFinalPrefix = combineAsrSessionText(pendingAsrFinalPrefix, deferred, true);
    log.info(`Deferred user speech merged into pending turn: "${deferred.slice(0, 72)}"`);
    schedulePendingAsrFinal(pendingTextForSessionUpdate(liveTail), "deferred merge");
  }

  /** Reconnect ASR after response cycle so accumulated echo text is cleared. */
  async function reopenAsr() {
    if (
      interviewDone ||
      isTransitioning ||
      browserWs.readyState !== WebSocket.OPEN
    ) {
      return;
    }

    // Cancelling TTS must not reset Qwen in the middle of the user's interruption.
    if (preserveAsrOnReopen && asrAlive && asrWs?.readyState === WebSocket.OPEN) {
      suppressAsrResults = false;
      if (ASR_PROVIDER !== "seed") mergeDeferredUtteranceIntoPending();
      log.info("Preserving ASR while interrupted user speech is being finalized");
      return;
    }
    try {
      await connectAsr();
      if (
        interviewDone ||
        isTransitioning ||
        browserWs.readyState !== WebSocket.OPEN
      ) {
        disconnectAsr();
        return;
      }
      if (!keepAliveInterval) {
        keepAliveInterval = setInterval(sendKeepAliveSilence, 5000);
      }
      // Only clear suppression if no new response cycle is running
      if (!generatingResponse) {
        suppressAsrResults = false;
      }

      const flushed = pendingUserUtteranceWhileSuppressed.trim();
      pendingUserUtteranceWhileSuppressed = "";
      if (
        flushed &&
        !interviewDone &&
        browserWs.readyState === WebSocket.OPEN &&
        !looksLikeAssistantPlaybackEcho(flushed, questionTranscript) &&
        !isDuplicateUserFinal(flushed) &&
        !shouldIgnoreVolcContinuationFragment(
          flushed,
          questionTranscript,
          lastAssistantMessageWallClockMs,
          isZh,
        )
      ) {
        if (ASR_PROVIDER !== "seed") {
          // Non-Seed: a word deferred during playback ("Just.", "Umm.") is usually the start of an
          // answer. Route it through the pending path (coalesce window, filler drop, speech-start
          // hold) instead of committing it as a turn of its own.
          if (classifyAsrTurnTail(flushed) === "filler_only") {
            log.info(`ASR suppression flush dropped — filler only: "${flushed.slice(0, 72)}"`);
          } else {
            pendingAsrFinalPrefix = combineAsrSessionText(pendingAsrFinalText || pendingAsrFinalPrefix, flushed, true);
            log.info(`ASR suppression flush — deferred user kept pending: "${flushed.slice(0, 72)}"`);
            schedulePendingAsrFinal(pendingTextForSessionUpdate(""), "deferred during playback");
          }
        } else {
          log.info(`ASR suppression flush — deferred user: "${flushed.slice(0, 72)}..."`);
          browserWs.send(JSON.stringify({
            type: "asr", ...ASR_TRANSCRIPT_METADATA,
            data: { results: [{ text: flushed, definite: true }] },
          }));
          browserWs.send(JSON.stringify({ type: "asr_ended", ...ASR_TRANSCRIPT_METADATA, text: flushed }));
          await handleUserUtterance(flushed);
        }
      } else if (flushed && isDuplicateUserFinal(flushed)) {
        log.info(
          `ASR suppression flush skipped — duplicate USER final (already answered): "${flushed.slice(0, 72)}..."`,
        );
      } else if (
        flushed &&
        shouldIgnoreVolcContinuationFragment(
          flushed,
          questionTranscript,
          lastAssistantMessageWallClockMs,
          isZh,
        )
      ) {
        log.info(
          `ASR suppression flush skipped — split-noise fragment: "${flushed.slice(0, 72)}..."`,
        );
      }

      log.info("ASR reconnected — ready for user input");
    } catch (err) {
      log.error("ASR reopen failed:", err instanceof Error ? err.message : err);
      autoReconnectAsr().catch((reconnectErr) => {
        log.error("All ASR reconnect attempts failed:", reconnectErr instanceof Error ? reconnectErr.message : reconnectErr);
        if (browserWs.readyState === WebSocket.OPEN) {
          browserWs.send(JSON.stringify({ type: "disconnected" }));
          browserWs.close();
        }
      });
    }
  }

  function buildAsrContext(): Record<string, unknown> | undefined {
    const contextData: { text: string }[] = [];

    const currentQ = sortedQuestions[currentQuestionIndex];
    if (currentQ) {
      contextData.push({ text: `Interview topic: ${ctx.title}` });
      contextData.push({ text: `Current question: ${currentQ.text}` });
    }

    const recentTranscript = questionTranscript.slice(-6);
    for (const entry of recentTranscript) {
      contextData.push({ text: `${entry.role}: ${entry.text}` });
    }

    if (contextData.length === 0) return undefined;
    return {
      context: JSON.stringify({
        context_type: "dialog_ctx",
        context_data: contextData,
      }),
    };
  }

  async function connectAsr() {
    const generation = ++asrConnectGeneration;
    asrIntentionalClose = false;
    const reqid = randomUUID().replace(/-/g, "");
    // Each websocket reports a cumulative transcript of its own audio only.
    resetAsrSessionState(asrSession);

    const asrConfig: BigModelAsrConfig = {
      language: ASR_PROVIDER === "seed" ? resolveBigModelAsrLanguage(ctx.language) : ctx.language,
      format: "pcm",
      rate: 16000,
      bits: 16,
      channels: 1,
      codec: "raw",
      showUtterance: true,
      resultType: "full",
      enablePunc: true,
      enableDdc: true,
      endWindowSize: ASR_PROVIDER === "sarvam" ? SARVAM_ASR_SILENCE_MS : ASR_END_WINDOW_MS,
      forceToSpeechTime: ASR_FORCE_SPEECH_MS,
      enableNonstream: true,
      ssdVersion: "200",
      corpus: buildAsrContext(),
    };

    if (asrWs) {
      asrWs.removeAllListeners();
      try { asrWs.close(); } catch { /* ignore */ }
    }

    asrWs = null;
    asrAlive = false;
    const nextWs = await openStreamingAsr(asrConfig, reqid);
    if (generation !== asrConnectGeneration || asrIntentionalClose || interviewDone || browserWs.readyState !== WebSocket.OPEN) {
      nextWs.close();
      return;
    }
    asrWs = nextWs;
    asrAlive = true;
    log.info(`ASR connected: provider=${ASR_PROVIDER}`);
    // utterance_idx restarts with every provider session.
    noteProviderSpeechEvent(providerSpeech, { type: "final" }, Date.now());

    nextWs.on("message", (data: Buffer) => {
      try {
        if (asrWs !== nextWs) return;
        const resp = nextWs.parseMessage(Buffer.from(data));
        if (!resp) return;

        if (resp.speechEvent) {
          handleProviderSpeechEvent(resp.speechEvent);
          // VAD-only signals carry no transcript; keep them out of the session tracker,
          // where an empty packet would read as the provider retracting the text.
          if (resp.speechEvent.type !== "final") return;
        }

        if (resp.errorCode != null) {
          log.error(`ASR error: ${resp.errorCode} ${resp.errorMessage}`);
          if (ASR_PROVIDER !== "seed") nextWs.close();
          return;
        }

        if (interviewDone) return;

        // Volcengine resends the whole session transcript on every packet, so derive the one
        // uncommitted update it represents instead of replaying each finished segment.
        const update = deriveAsrSessionUpdate(asrSession, resp, ASR_PROVIDER !== "seed");

        if (!update.text && ASR_PROVIDER !== "seed" && update.changed) {
          clearHeldBargeInInterim();
          clearAsrInterimStall();
          if (pendingAsrFinalPrefix) {
            // The replacement task retracted only its own hypothesis. Keep the
            // earlier audio's transcript and endpoint it after speech settles.
            log.info("ASR task retraction retained speech from the previous connection");
            schedulePendingAsrFinal(pendingAsrFinalPrefix, "task retraction");
          } else {
            clearPendingAsrFinal();
            preserveAsrOnReopen = false;
            sendAsrCancelled("provider_retraction");
          }
          return;
        }
        if (!update.text) {
          if (resp.messageType !== 1 && resp.messageType !== 9) {
            log.info(`ASR non-text msg: type=${resp.messageType}, code=${resp.code}, seq=${resp.sequence}`);
          }
          return;
        }

        // A repeat of an already-settled segment says nothing new.
        if (!update.changed) return;

        const definite = update.definite;
        let text = update.text;

        // Server-side barge-in: interim speech during TTS → cancel TTS immediately
        const bargeIn = ASR_PROVIDER === "seed" ? shouldHoldBargeInInterimForFinal({
          text,
          definite,
          ttsSpeaking,
          endingInterview,
        }) : ttsSpeaking && !endingInterview && isQwenBargeInCandidate(text, definite)
          // Sarvam: speaker echo of the reply, a lone filler or a single stray word must not stop playback.
          && (ASR_PROVIDER !== "sarvam" || isConfirmedBargeIn(text, currentTtsText));
        if (bargeIn) {
          log.info(`Barge-in detected via ASR (${definite ? "final" : "interim"}: "${text.slice(0, 40)}") — cancelling TTS`);
          // The interrupted reply answered a fragment: take that turn back so the fragment and this
          // speech become one answer instead of two turns that each draw a reply.
          const retracted = ASR_PROVIDER !== "seed"
            && retractInflightUserTurn("barge-in", { allowDuringTts: true });
          if (retracted) preserveAsrOnReopen = true;
          else if (!definite) holdBargeInInterim(text);
          else preserveAsrOnReopen = true;
          cancelTts();
          suppressAsrResults = false;
          generatingResponse = false;
          if (browserWs.readyState === WebSocket.OPEN) {
            browserWs.send(JSON.stringify({ type: "interrupt" }));
          }
          if (definite || retracted) {
            schedulePendingAsrFinal(pendingTextForSessionUpdate(text), definite ? "barge-in definite" : "barge-in merged");
          }
          return;
        }

        // Non-Seed: the candidate resumed before the reply to their last turn started playing.
        // Abort that reply and merge the turn with the new speech.
        if (
          ASR_PROVIDER !== "seed" &&
          suppressAsrResults &&
          !ttsSpeaking &&
          text.trim().length >= 2 &&
          inflightUserTurn &&
          !inflightUserTurn.ttsStarted
        ) {
          retractInflightUserTurn(definite ? "candidate resumed (final)" : "candidate resumed");
        }

        if (heldBargeInInterimText && text.trim()) {
          if (ASR_PROVIDER === "seed" || heldBargeInAsr !== nextWs) {
            text = mergeAsrSegments(heldBargeInInterimText, text);
          }
          clearHeldBargeInInterim();
        }

        // During suppression, defer user finals for flush after reopenAsr.
        // Echo of TTS is mostly definite; we guard on flush. Forward interims
        // only when not playing TTS so live captions work during LLM wait.
        if (suppressAsrResults) {
          const suppressedText = text.trim();
          if (
            suppressedText.length >= 2 &&
            !definite &&
            !ttsSpeaking &&
            browserWs.readyState === WebSocket.OPEN &&
            !isDuplicateUserFinal(suppressedText) &&
            !shouldIgnoreVolcContinuationFragment(
              suppressedText,
              questionTranscript,
              lastAssistantMessageWallClockMs,
              isZh,
            )
          ) {
            browserWs.send(JSON.stringify({
              type: "asr", ...ASR_TRANSCRIPT_METADATA,
              data: { results: [{ text: suppressedText, definite }] },
            }));
          }
          if (definite) {
            if (suppressedText.length >= 2) {
              if (
                shouldIgnoreVolcContinuationFragment(
                  suppressedText,
                  questionTranscript,
                  lastAssistantMessageWallClockMs,
                  isZh,
                )
              ) {
                return;
              }
              const prevPending = pendingUserUtteranceWhileSuppressed.trim();
              const incomingDup = isDuplicateUserFinal(suppressedText);
              const sameAsPending =
                normalizeUserUtteranceKey(suppressedText)
                === normalizeUserUtteranceKey(prevPending);

              // Volc can emit a late duplicate definite for an old turn after a newer utterance
              // was deferred here — blindly overwriting would drop the real follow-up on flush.
              if (
                prevPending &&
                incomingDup &&
                !sameAsPending
              ) {
                log.info(
                  `Keeping deferred utterance — ignoring stale duplicate: "${suppressedText.slice(0, 72)}..."`,
                );
              } else if (!incomingDup || sameAsPending) {
                pendingUserUtteranceWhileSuppressed = suppressedText;
              } else if (!prevPending) {
                log.info(
                  `Suppressed ASR final skipped (already answered, nothing deferred): "${suppressedText.slice(0, 72)}..."`,
                );
              }
            }
          }
          return;
        }

        if (endingInterview) return;

        if (!asrSessionFirstSpeechAt && text.trim()) {
          asrSessionFirstSpeechAt = Date.now();
        }

        const pendingText = pendingTextForSessionUpdate(text);

        if (!definite) {
          sendAsrInterim(pendingText);
          trackAsrInterimStall(pendingText);

          // Speech resumed after an endpoint (a short pause mid-answer): keep the turn open
          // and push the commit out so the rest of the sentence lands in the same turn.
          if (pendingAsrFinalText) {
            clearWaitNudge();
            // Only real growth restarts the quiet clock. `definite` can flip back to false with the
            // wording unchanged, and treating that as new speech re-armed the timer indefinitely,
            // which also hid the stuck-text and max-hold safety valves that key off this timestamp.
            const grew =
              normalizeUserUtteranceKey(pendingAsrFinalText)
              !== normalizeUserUtteranceKey(pendingText);
            pendingAsrFinalText = pendingText;
            if (grew) pendingAsrFinalLastChangedAt = Date.now();
            if (pendingHeldForSpeechStart) {
              // Commit stays paused until the next final (or the safety hold expires).
              log.info(`ASR continuation merged (held for speech): "${pendingText.slice(0, 80)}"`);
              return;
            }
            if (pendingAsrFinalTimer) {
              clearTimeout(pendingAsrFinalTimer);
            }
            const delay = pendingAsrFinalDelay(pendingText);
            pendingAsrFinalTimer = setTimeout(() => {
              flushPendingAsrFinal("coalesced");
            }, delay);
            sendAsrPending(pendingText, delay);
            log.info(`ASR continuation merged: "${pendingText.slice(0, 80)}"`);
          }
          return;
        }

        clearAsrInterimStall();

        const finalText = pendingText.trim();
        if (finalText.length >= 2) {
          schedulePendingAsrFinal(finalText, "definite");
        } else {
          clearPendingAsrFinal();
        }
      } catch (err) {
        log.error("ASR parse error:", err);
      }
    });

    nextWs.on("close", (code: number, reason: Buffer) => {
      if (asrWs !== nextWs) return;
      const reasonStr = reason?.toString() || "";
      log.warn(`ASR WS closed (code=${code}, reason="${reasonStr}")`);
      asrAlive = false;

      // Don't auto-reconnect if we intentionally closed (will reopen later)
      if (asrIntentionalClose) return;
      if (isTransitioning || interviewDone) return;
      if (browserWs.readyState !== WebSocket.OPEN) return;

      // Unexpected socket loss has the same task boundary as a recovery
      // rotation. Carry recognized speech and buffer audio during reconnect.
      pendingAsrFinalPrefix = pendingAsrFinalText || asrInterimStallText || pendingAsrFinalPrefix;
      asrRotationPending = true;
      asrRotationRecoveryUntil = Date.now() + ASR_LONG_FINAL_COALESCE_MS;
      autoReconnectAsr().catch((err) => {
        log.error("All ASR reconnect attempts failed:", err instanceof Error ? err.message : err);
        if (browserWs.readyState === WebSocket.OPEN) {
          browserWs.send(JSON.stringify({ type: "disconnected" }));
          browserWs.close();
        }
      });
    });

    nextWs.on("error", (err: Error) => {
      log.error(`ASR WS error: ${err.message}`);
    });

    if (asrRotationPending) {
      const bufferedChunks = pendingAsrRotationAudio.length;
      while (
        pendingAsrRotationAudio.length > 0 &&
        asrWs.readyState === WebSocket.OPEN
      ) {
        const pcm = pendingAsrRotationAudio.shift();
        if (!pcm) break;
        asrWs.sendAudio(pcm);
      }
      asrRotationPending = false;
      if (bufferedChunks > 0) {
        log.info(`ASR rotation replayed ${bufferedChunks} buffered audio chunk(s)`);
      }
    }

    log.info(`ASR ready: provider=${ASR_PROVIDER}`);
  }

  const MAX_RECONNECT_ATTEMPTS = 3;
  const RECONNECT_DELAY_MS = 1000;

  async function autoReconnectAsr(): Promise<void> {
    browserWs.send(JSON.stringify({ type: "session_reconnecting" }));

    for (let attempt = 1; attempt <= MAX_RECONNECT_ATTEMPTS; attempt++) {
      if (interviewDone || browserWs.readyState !== WebSocket.OPEN) return;

      const delay = RECONNECT_DELAY_MS * attempt;
      log.info(`ASR auto-reconnect attempt ${attempt}/${MAX_RECONNECT_ATTEMPTS} (waiting ${delay}ms)...`);
      await new Promise((r) => setTimeout(r, delay));

      if (interviewDone || browserWs.readyState !== WebSocket.OPEN) return;

      try {
        await connectAsr();

        if (!keepAliveInterval) {
          keepAliveInterval = setInterval(sendKeepAliveSilence, 5000);
        }

        browserWs.send(JSON.stringify({ type: "session_reconnected" }));
        log.info(`ASR auto-reconnect succeeded on attempt ${attempt}`);
        return;
      } catch (err) {
        log.warn(`ASR auto-reconnect attempt ${attempt} failed:`, err instanceof Error ? err.message : err);
      }
    }

    throw new Error("Exhausted all reconnect attempts");
  }

  // ── Initialize ─────────────────────────────────────────────────

  const greeting = currentQuestionIndex > 0
    ? buildResumeGreeting(ctx, currentQuestionIndex)
    : buildGreeting(ctx);

  log.info("Greeting:", greeting.slice(0, 200) + "...");

  try {
    await connectAsr();

    browserWs.send(JSON.stringify({ type: "ready", sessionId: randomUUID() }));

    browserWs.send(
      JSON.stringify({
        type: "question_change",
        questionIndex: currentQuestionIndex,
        totalQuestions: sortedQuestions.length,
      })
    );

    suppressAsrResults = true;
    log.info(`Starting greeting TTS for Q${currentQuestionIndex + 1}`);
    speakAndHandle(greeting, { trackInTranscript: false })
      .then(() => {
        if (!interviewDone && browserWs.readyState === WebSocket.OPEN) {
          // Reconnect ASR to clear echo accumulated during greeting TTS
          reopenAsr().catch(log.error);
        }
      })
      .catch(log.error);
  } catch (err) {
    log.error("Failed to initialize:", err);
    browserWs.send(
      JSON.stringify({
        type: "error",
        message: `Connection failed: ${err instanceof Error ? err.message : err}`,
      })
    );
    browserWs.close();
    return;
  }

  // ── Browser message handling ────────────────────────────────────

  browserWs.on("message", (data) => {
    try {
      const msg = JSON.parse(data.toString());

      if (msg.type === "audio" && msg.data) {
        const pcm = Buffer.from(msg.data, "hex");
        noteIncomingAudioActivity(pcm);
        if (isTransitioning) return;
        if (!asrAlive || !asrWs || asrWs.readyState !== WebSocket.OPEN) {
          if (asrRotationPending) {
            pendingAsrRotationAudio.push(pcm);
            while (pendingAsrRotationAudio.length > ASR_MAX_PENDING_CHUNKS) {
              pendingAsrRotationAudio.shift();
            }
          }
          return;
        }
        asrWs.sendAudio(pcm);
        lastRealAudioForwardedAt = Date.now();
      } else if (msg.type === "barge_in") {
        if (ttsSpeaking || generatingResponse) {
          log.info("Client barge-in signal received — cancelling TTS");
          // Abort an in-flight generation too, and merge the turn it answered with what follows.
          if (ASR_PROVIDER !== "seed") retractInflightUserTurn("client barge-in", { allowDuringTts: true });
          if (ASR_PROVIDER !== "seed") preserveAsrOnReopen = true;
          cancelTts();
          suppressAsrResults = false;
          generatingResponse = false;
          if (browserWs.readyState === WebSocket.OPEN) {
            browserWs.send(JSON.stringify({ type: "interrupt" }));
          }
        }
      } else if (msg.type === "playback_ended") {
        const playbackAck = pendingPlaybackAck;
        if (
          playbackAck &&
          typeof msg.utteranceId === "string" &&
          playbackAck.utteranceId === msg.utteranceId
        ) {
          log.debug(`Browser playback completed (${msg.utteranceId})`);
          playbackAck.complete();
        }
      } else if (msg.type === "text_input" && msg.content) {
        const userText = (msg.content as string).trim();
        if (userText && !isTransitioning && !interviewDone) {
          const source = typeof msg.source === "string" ? msg.source : "";
          if (source === "asr_interim_watchdog" && shouldIgnoreAsrInterimReplay(userText)) {
            log.info(`ASR interim replay skipped — stale tail fragment: "${userText.slice(0, 72)}..."`);
            if (browserWs.readyState === WebSocket.OPEN) {
              browserWs.send(JSON.stringify({ type: "interrupt" }));
            }
            return;
          }

          cancelTts();
          browserWs.send(JSON.stringify({ type: "interrupt" }));
          browserWs.send(JSON.stringify({
            type: "asr_ended", ...ASR_TRANSCRIPT_METADATA,
            text: userText,
            ...(source === "chat" ? { source: "chat" } : {}),
          }));
          handleUserUtterance(userText, { retractable: false }).catch(log.error);
          log.info(`Text input${source ? ` (${source})` : ""}: "${userText.slice(0, 60)}..."`);
        }
      } else if (msg.type === "next_question") {
        log.info("Browser requested next question");
        handleTransition().catch(log.error);
      } else if (msg.type === "prev_question") {
        log.info("Browser requested previous question");
        handlePreviousTransition().catch(log.error);
      } else if (msg.type === "text" && msg.content) {
        speakText(msg.content).catch(log.error);
      } else if (msg.type === "code_update") {
        currentCodeContent = (msg.content as string) || "";
        currentCodeLanguage = (msg.language as string) || "plaintext";
      } else if (msg.type === "whiteboard_update") {
        const img = (msg.imageDataUrl as string) || "";
        const requestId = typeof msg.requestId === "string" ? msg.requestId : "";
        if (img && img !== latestWhiteboardImage) {
          latestWhiteboardImage = img;
          whiteboardDirty = true;
          log.info(`Whiteboard update received (${Math.round(img.length / 1024)}KB, dirty=true)`);
        }
        if (requestId) {
          settleWhiteboardSnapshotRequest(requestId, Boolean(img));
        } else if (img) {
          settleAllWhiteboardSnapshotRequests(true);
        }
      } else if (msg.type === "whiteboard_snapshot_unavailable") {
        const requestId = typeof msg.requestId === "string" ? msg.requestId : "";
        if (requestId) {
          settleWhiteboardSnapshotRequest(requestId, false);
        }
      } else if (msg.type === "ping") {
        browserWs.send(JSON.stringify({ type: "pong" }));
      }
    } catch (err) {
      log.error("Error handling browser message:", err);
    }
  });

  browserWs.on("close", () => {
    log.info("Browser disconnected");
    interviewDone = true;
    clearPendingAsrFinal();
    settleAllWhiteboardSnapshotRequests(false);
    cancelTts();
    if (keepAliveInterval) { clearInterval(keepAliveInterval); keepAliveInterval = null; }
    if (finalResponseTimeout) clearTimeout(finalResponseTimeout);
    if (pendingLastQuestionTimeout) clearTimeout(pendingLastQuestionTimeout);
    if (asrAlive && asrWs && asrWs.readyState === WebSocket.OPEN) {
      try {
        asrWs.finish();
      } catch { /* ignore */ }
    }
    asrWs?.removeAllListeners();
    asrWs?.close();
  });

  browserWs.on("error", (err) => {
    log.error("Browser WS error:", err.message);
  });

  // ── Keep-alive: send silence periodically for ASR ──────────────

  keepAliveInterval = setInterval(sendKeepAliveSilence, 5000);
}
