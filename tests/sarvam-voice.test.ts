import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { WebSocket, WebSocketServer } from "ws";

import * as relayLlm from "../server/relay-llm";
import {
  buildSarvamAsrUrl,
  createSarvamAsrState,
  parseSarvamAsrResponse,
  resolveSarvamAsrMode,
  resolveSarvamLanguageCode,
} from "../server/sarvam-asr";
import {
  createPcm16Aligner,
  resolveSarvamTtsLanguage,
  splitSarvamText,
  stripWavHeader,
  synthesizeSarvamSpeech,
} from "../server/sarvam-tts";
import { asrApiKeyEnvName, connectStreamingAsr, resolveAsrProvider } from "../server/streaming-asr";
import { buildRelayTargets } from "../src/lib/voice/relay-routing";

async function localServer(t: { after(fn: () => void): void }) {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  t.after(() => { for (const c of server.clients) c.terminate(); server.close(); });
  return { server, url: `ws://127.0.0.1:${address.port}` };
}

function wav(pcm: Buffer): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(24000, 24); header.writeUInt32LE(48000, 28);
  header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

// ── Speech-to-text ──────────────────────────────────────────────────

test("Sarvam is a selectable ASR provider with its own key name", () => {
  assert.equal(resolveAsrProvider("Sarvam"), "sarvam");
  assert.equal(asrApiKeyEnvName("sarvam"), "SARVAM_API_KEY");
  assert.throws(() => resolveAsrProvider("nope"), /sarvam/);
});

test("interview languages map to Sarvam codes; Hindi uses codemix", () => {
  assert.equal(resolveSarvamLanguageCode("hi"), "hi-IN");
  assert.equal(resolveSarvamLanguageCode("Hindi (हिन्दी)"), "hi-IN");
  assert.equal(resolveSarvamLanguageCode("en"), "en-IN");
  assert.equal(resolveSarvamLanguageCode("en-US"), "en-IN");
  assert.equal(resolveSarvamLanguageCode("ta-in"), "ta-IN");
  assert.equal(resolveSarvamLanguageCode("zh"), "auto");
  assert.equal(resolveSarvamAsrMode("hi"), "codemix");
  assert.equal(resolveSarvamAsrMode("en"), "transcribe");
  assert.equal(resolveSarvamAsrMode("hi", "verbatim"), "verbatim");

  const url = new URL(buildSarvamAsrUrl({ language: "hi", silenceMs: 50, threshold: 0.4 }));
  assert.equal(url.origin + url.pathname, "wss://api.sarvam.ai/speech-to-text-realtime/ws");
  assert.equal(url.searchParams.get("language_code"), "hi-IN");
  assert.equal(url.searchParams.get("model"), "saaras:v4");
  assert.equal(url.searchParams.get("mode"), "codemix");
  assert.equal(url.searchParams.get("sample_rate"), "16000");
  assert.equal(url.searchParams.get("encoding"), "linear16");
  assert.equal(url.searchParams.get("silence_duration_ms"), "200", "clamped");
  assert.equal(url.searchParams.get("threshold"), "0.4");
});

test("Sarvam transcripts become cumulative utterances; late partials never reopen a final", () => {
  const state = createSarvamAsrState();
  // VAD signals carry no transcript, only the speech event the relay uses to hold a turn.
  assert.deepEqual(
    parseSarvamAsrResponse(state, { event: "vad.speech_start", utterance_idx: 0 }),
    { messageType: 0, speechEvent: { type: "start", utteranceIdx: 0 } },
  );
  let r = parseSarvamAsrResponse(state, { event: "transcript.partial", utterance_idx: 0, text: "मेरा नाम" });
  assert.deepEqual(r?.utterances, [{ text: "मेरा नाम", definite: false }]);
  assert.equal(r?.speechEvent, undefined, "partials are not speech events");
  assert.deepEqual(
    parseSarvamAsrResponse(state, { event: "vad.speech_end", utterance_idx: 0 }),
    { messageType: 0, speechEvent: { type: "end", utteranceIdx: 0 } },
  );
  r = parseSarvamAsrResponse(state, { event: "transcript.final", utterance_idx: 0, text: "मेरा नाम Asha है" });
  assert.equal(r?.text, "मेरा नाम Asha है");
  assert.deepEqual(r?.speechEvent, { type: "final", utteranceIdx: 0 });
  assert.equal(parseSarvamAsrResponse(state, { event: "transcript.partial", utterance_idx: 0, text: "x" }), null);
  r = parseSarvamAsrResponse(state, { event: "transcript.partial", utterance_idx: 1, text: "I know SQL" });
  assert.equal(r?.text, "मेरा नाम Asha है I know SQL");
  assert.equal(r?.utterances?.length, 2);
  assert.equal(parseSarvamAsrResponse(state, { event: "error", is_fatal: false, code: "invalid_config" }), null);
  assert.equal(parseSarvamAsrResponse(state, { event: "error", is_fatal: true, message: "bad key" })?.errorMessage, "bad key");
});

test("Sarvam ASR connection waits for session.begin, sends base64 PCM and ends once", async (t) => {
  const { server, url } = await localServer(t);
  const received: Array<Record<string, unknown>> = [];
  let headers: Record<string, string | string[] | undefined> = {};
  let begin!: () => void;
  const connected = new Promise<void>((resolve) => {
    server.on("connection", (socket, req) => {
      headers = req.headers;
      begin = () => socket.send(JSON.stringify({ event: "session.begin", request_id: "r1", config: {} }));
      socket.on("message", (d) => received.push(JSON.parse(d.toString())));
      resolve();
    });
  });
  let ready = false;
  let target = "";
  const pending = connectStreamingAsr(
    { provider: "sarvam", apiKey: "sk-test-only", requestId: "r", config: { language: "en", endWindowSize: 900 } },
    (u, options) => { target = u; return new WebSocket(url, options); },
  ).then((c) => { ready = true; return c; });
  await connected;
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(ready, false, "not ready before session.begin");
  begin();
  const connection = await pending;
  t.after(() => connection.close());
  assert.equal(headers["api-subscription-key"], "sk-test-only");
  assert.match(target, /speech-to-text-realtime\/ws\?language_code=en-IN/);
  assert.match(target, /silence_duration_ms=900/);

  const pcm = Buffer.from([1, 2, 3, 4]);
  connection.sendAudio(pcm);
  connection.finish();
  connection.finish();
  connection.sendAudio(pcm);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(received, [{ event: "audio_input", audio: pcm.toString("base64") }, { event: "end" }]);
  const parsed = connection.parseMessage(Buffer.from(JSON.stringify({ event: "error", message: "key sk-test-only rejected" })));
  assert.equal(parsed?.errorMessage, "key [redacted] rejected");
});

test("a fatal Sarvam error during setup rejects the connection", async (t) => {
  const { server, url } = await localServer(t);
  server.on("connection", (s) => s.send(JSON.stringify({ event: "error", code: "invalid_subscription_key", is_fatal: true, message: "Invalid key" })));
  await assert.rejects(
    connectStreamingAsr({ provider: "sarvam", apiKey: "sk-test-fatal", requestId: "r", config: {} }, (_u, o) => new WebSocket(url, o)),
    /Invalid key/,
  );
});

// ── Text-to-speech ──────────────────────────────────────────────────

test("TTS helpers: language, splitting, WAV header and sample alignment", () => {
  assert.equal(resolveSarvamTtsLanguage("hi"), "hi-IN");
  assert.equal(resolveSarvamTtsLanguage("en"), "en-IN");
  assert.equal(resolveSarvamTtsLanguage("zh"), "en-IN");

  const long = "This is one sentence. ".repeat(200);
  const parts = splitSarvamText(long, 500);
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 500));
  assert.equal(parts.join(" ").replace(/\s+/g, " "), long.trim().replace(/\s+/g, " "));
  assert.deepEqual(splitSarvamText("   "), []);

  const pcm = Buffer.from([1, 2, 3, 4, 5, 6]);
  assert.deepEqual(stripWavHeader(wav(pcm)), pcm);
  assert.deepEqual(stripWavHeader(pcm), pcm);

  const align = createPcm16Aligner();
  assert.equal(align(Buffer.from([1, 2, 3])).length, 2);
  assert.deepEqual(align(Buffer.from([4])), Buffer.from([3, 4]));
});

test("Sarvam TTS streams PCM over the WebSocket and finishes on the final event", async (t) => {
  const { server, url } = await localServer(t);
  const fromClient: Array<{ type: string; data?: Record<string, unknown> }> = [];
  server.on("connection", (socket) => {
    socket.on("message", (d) => {
      const msg = JSON.parse(d.toString());
      fromClient.push(msg);
      if (msg.type === "flush") {
        socket.send(JSON.stringify({ type: "audio", data: { audio: wav(Buffer.from([1, 2, 3])).toString("base64") } }));
        socket.send(JSON.stringify({ type: "audio", data: { audio: Buffer.from([4, 5, 6, 7, 8]).toString("base64") } }));
        socket.send(JSON.stringify({ type: "event", data: { event_type: "final" } }));
      }
    });
  });
  let target = "";
  const events = [];
  for await (const e of synthesizeSarvamSpeech("नमस्ते Asha", { apiKey: "k", language: "hi", speaker: "priya" }, undefined, {
    socketFactory: (u, o) => { target = u; return new WebSocket(url, o); },
  })) events.push(e);

  assert.match(target, /text-to-speech\/ws\?model=bulbul%3Av3&send_completion_event=true/);
  assert.deepEqual(fromClient.map((m) => m.type), ["config", "text", "flush"]);
  assert.deepEqual(fromClient[0]!.data, { language_code: "hi-IN", speaker: "priya", speech_sample_rate: 24000, output_audio_codec: "linear16" });
  const audio = Buffer.concat(events.filter((e) => e.type === "audio").map((e) => e.audio!));
  assert.deepEqual(audio, Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]), "header stripped, samples kept aligned");
  assert.deepEqual(events.slice(-2).map((e) => e.type), ["sentence_end", "done"]);
});

test("Sarvam TTS falls back to REST when the stream fails before audio, and redacts the key", async (t) => {
  const { server, url } = await localServer(t);
  server.on("connection", (s) => s.on("message", () => s.send(JSON.stringify({ type: "error", data: { message: "busy" } }))));
  const calls: Array<{ url: string; body: Record<string, unknown>; headers: Record<string, string> }> = [];
  const okFetch = (async (u: string, init: RequestInit) => {
    calls.push({ url: u, body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string> });
    return new Response(JSON.stringify({ audios: [wav(Buffer.from([9, 9, 8, 8])).toString("base64")] }), { status: 200 });
  }) as unknown as typeof fetch;
  const events = [];
  for await (const e of synthesizeSarvamSpeech("Hello", { apiKey: "sk-secret" }, undefined, {
    socketFactory: (_u, o) => new WebSocket(url, o), fetchImpl: okFetch,
  })) events.push(e);
  assert.equal(calls[0]!.url, "https://api.sarvam.ai/text-to-speech");
  assert.equal(calls[0]!.headers["api-subscription-key"], "sk-secret");
  assert.equal(calls[0]!.body.output_audio_codec, "linear16");
  assert.equal(calls[0]!.body.language_code, "en-IN");
  assert.deepEqual(events.find((e) => e.type === "audio")?.audio, Buffer.from([9, 9, 8, 8]));
  assert.equal(events.at(-1)?.type, "done");

  const badFetch = (async () => new Response("key sk-secret invalid", { status: 403 })) as unknown as typeof fetch;
  const failed = [];
  for await (const e of synthesizeSarvamSpeech("Hello", { apiKey: "sk-secret" }, undefined, {
    socketFactory: (_u, o) => new WebSocket(url, o), fetchImpl: badFetch,
  })) failed.push(e);
  const last = failed.at(-1)!;
  assert.equal(last.type, "error");
  assert.match(last.error!, /busy; REST fallback: Sarvam TTS HTTP 403/);
  assert.ok(!last.error!.includes("sk-secret"));
});

// ── Chat model and routing ──────────────────────────────────────────

test("RELAY_LLM_PROVIDER=sarvam calls Sarvam chat with reasoning off and strips think blocks", async () => {
  const keys = ["RELAY_LLM_PROVIDER", "RELAY_LLM_MODEL", "RELAY_LLM_API_KEY", "RELAY_LLM_BASE_URL", "SARVAM_API_KEY", "MINIMAX_API_KEY"];
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  process.env.RELAY_LLM_PROVIDER = "sarvam";
  process.env.SARVAM_API_KEY = "sk-sarvam";
  relayLlm.resetRelayLlmCacheForTests();
  const realFetch = globalThis.fetch;
  let sent: { url: string; body: Record<string, unknown>; auth: string } | null = null;
  globalThis.fetch = (async (u: string, init: RequestInit) => {
    sent = { url: u, body: JSON.parse(String(init.body)), auth: (init.headers as Record<string, string>).Authorization };
    return new Response(JSON.stringify({ choices: [{ message: { content: "<think>hmm</think> Tell me about indexes." } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  try {
    assert.equal(relayLlm.getRelayLlmModel(), "sarvam-105b-conversations");
    const text = await relayLlm.callRelayLLM("prompt", 120);
    assert.equal(text, "Tell me about indexes.");
    assert.equal(sent!.url, "https://api.sarvam.ai/v1/chat/completions");
    assert.equal(sent!.auth, "Bearer sk-sarvam");
    assert.equal(sent!.body.reasoning_effort, null);
    assert.equal(sent!.body.max_tokens, 120);
  } finally {
    globalThis.fetch = realFetch;
    for (const k of keys) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; }
    relayLlm.resetRelayLlmCacheForTests();
  }
});

test("Hindi follows the relay preference only when the voice relay is Indic-capable", () => {
  const base = { language: "hi", voiceRelayUrl: "wss://a/ws/voice", openAiRelayUrl: "wss://a/ws/openai-voice", primaryPreference: "voice" as const };
  assert.equal(buildRelayTargets({ ...base, voiceRelayIndic: false })[0]!.kind, "openai");
  assert.equal(buildRelayTargets({ ...base, voiceRelayIndic: true })[0]!.kind, "voice");
  assert.equal(buildRelayTargets({ ...base, language: "en", voiceRelayIndic: false })[0]!.kind, "voice");
});
