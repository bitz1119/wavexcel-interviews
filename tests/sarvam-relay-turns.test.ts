import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import WebSocket from "ws";
import { signRelayTicket } from "../src/lib/session-token";

const TEST_TOKEN_SECRET = "relay-sarvam-turns-test-secret-0123456789ab";
const testRelayTicket = () => signRelayTicket("u:test-user", Date.now(), Buffer.from(TEST_TOKEN_SECRET, "utf8"));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort(): Promise<number> {
  const socket = net.createServer();
  await new Promise<void>((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const port = (socket.address() as net.AddressInfo).port;
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  return port;
}

type RelayEvent = { type: string; text?: string; utteranceId?: string; data?: { text?: string; utteranceId?: string } };

/** Starts the relay with Sarvam ASR replayed from tests/fixtures/sarvam-turn-mock.cjs. */
async function startRelay(
  t: { after(fn: () => void | Promise<void>): void },
  env: Record<string, string> = {},
  opts: { ackOnlyGreeting?: boolean } = {},
) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "aural-sarvam-turns-"));
  const envFile = path.join(dir, "empty.env");
  await writeFile(envFile, "");
  const port = await freePort();
  const child = spawn(process.execPath, ["--import", "tsx", "--require", "./tests/fixtures/sarvam-turn-mock.cjs", "server/voice-relay.ts"], {
    env: {
      PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
      NODE_ENV: "test", SESSION_TOKEN_SECRET: TEST_TOKEN_SECRET, AURAL_ENV_FILE: envFile,
      VOICE_RELAY_PORT: String(port), VOICE_RELAY_HOST: "127.0.0.1",
      VOICE_ASR_PROVIDER: "sarvam", SARVAM_API_KEY: "local-test-placeholder",
      DOUBAO_APP_ID: "local-test", DOUBAO_ACCESS_TOKEN: "local-test-placeholder", VOICE_TTS_PROVIDER: "volc",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", (chunk) => { logs += chunk; });
  child.stderr.on("data", (chunk) => { logs += chunk; });
  t.after(() => { child.kill("SIGTERM"); });

  const deadline = Date.now() + 8_000;
  let ws: WebSocket | undefined;
  while (!ws && Date.now() < deadline) {
    const candidate = new WebSocket(`ws://127.0.0.1:${port}`);
    try {
      await new Promise<void>((resolve, reject) => { candidate.once("open", resolve); candidate.on("error", reject); });
      ws = candidate;
    } catch {
      candidate.terminate();
      if (child.exitCode !== null) throw new Error(logs);
      await sleep(50);
    }
  }
  if (!ws) throw new Error(`Relay startup failed: ${logs}`);
  t.after(() => ws?.terminate());

  const events: RelayEvent[] = [];
  let acked = 0;
  ws.on("message", (data, binary) => {
    if (binary) return;
    const event = JSON.parse(data.toString()) as RelayEvent;
    events.push(event);
    // Acknowledge playback at once, as the browser does when the audio finishes.
    if (event.type === "tts_ended" && event.utteranceId && !(opts.ackOnlyGreeting && acked > 0)) {
      acked++;
      ws?.send(JSON.stringify({ type: "playback_ended", utteranceId: event.utteranceId }));
    }
  });
  ws.send(JSON.stringify({
    type: "init", ticket: testRelayTicket(),
    context: { title: "Operating systems", language: "English", aiName: "Aural", followUpDepth: "MODERATE",
      questions: [{ text: "What is a deadlock?", type: "OPEN_ENDED", order: 0 }] },
  }));
  const until = async (predicate: () => boolean, timeoutMs = 8_000) => {
    const end = Date.now() + timeoutMs;
    while (!predicate()) { if (Date.now() > end) throw new Error(logs); await sleep(20); }
  };
  const speak = (level: number) => {
    const frame = Buffer.alloc(3200);
    for (let i = 0; i < frame.length; i += 2) frame.writeInt16LE(level, i);
    ws!.send(JSON.stringify({ type: "audio", data: frame.toString("hex") }));
  };
  await until(() => logs.includes("ASR reconnected — ready for user input"));
  const send = (message: Record<string, unknown>) => ws!.send(JSON.stringify(message));
  return { events, logs: () => logs, until, speak, send };
}

test("a thinking pause on Sarvam does not commit the fragment as its own turn", { timeout: 25_000 }, async (t) => {
  const relay = await startRelay(t);
  relay.speak(1000);
  // Longer than the old 1.5s coalesce window that split the production answer.
  await sleep(2_500);
  assert.equal(relay.events.some((e) => e.type === "asr_ended"), false, relay.logs());
  assert.match(relay.logs(), /ASR final pending \(definite, 4\d{3}ms\)/);
  relay.speak(2000);
  await relay.until(() => relay.events.some((e) => e.type === "asr_ended"));
  const finals = relay.events.filter((e) => e.type === "asr_ended");
  assert.equal(finals.length, 1);
  assert.match(finals[0].text ?? "", /good example of is\.?.*wait for each other forever/);
  assert.ok(relay.logs().includes("ASR speech start — holding pending final"), relay.logs());
  await relay.until(() => relay.logs().includes("MOCK_LLM_CALL 1"));
  assert.equal(relay.logs().includes("MOCK_LLM_CALL 2"), false);
});

test("speech resuming during generation retracts the turn and drops the stale reply", { timeout: 30_000 }, async (t) => {
  const relay = await startRelay(t, { MOCK_LLM_DELAY_MS: "3000", SARVAM_INCOMPLETE_FINAL_COALESCE_MS: "2500" });
  relay.speak(1000);
  await relay.until(() => relay.logs().includes("MOCK_LLM_CALL 1"));
  const ttsBefore = relay.events.filter((e) => e.type === "tts_text").length;
  relay.speak(2000);
  await relay.until(() => relay.events.some((e) => e.type === "user_turn_retracted"));
  await relay.until(() => relay.logs().includes("MOCK_LLM_ABORTED 1"));
  await relay.until(() => relay.logs().includes("MOCK_LLM_CALL 2"));
  // The second call sees one merged participant line, not the fragment plus its continuation.
  const second = relay.logs().split("MOCK_LLM_CALL 2")[1].split("\n")[0];
  assert.match(second, /good example of is\.? um Basically deadlock/);
  assert.equal((second.match(/Participant:/g) ?? []).length, 1, second);
  await relay.until(() => relay.events.filter((e) => e.type === "tts_text").length > ttsBefore);
  const spoken = relay.events.filter((e) => e.type === "tts_text").slice(ttsBefore);
  assert.equal(spoken.length, 1, "only the reply to the merged answer is spoken");
});

test("[WAIT] keeps the fragment pending instead of speaking", { timeout: 25_000 }, async (t) => {
  const relay = await startRelay(t, { MOCK_LLM_REPLY: "[WAIT]", SARVAM_INCOMPLETE_FINAL_COALESCE_MS: "2500" });
  const ttsBefore = relay.events.filter((e) => e.type === "tts_text").length;
  relay.speak(1000);
  await relay.until(() => relay.logs().includes("Model chose [WAIT]"));
  await relay.until(() => relay.events.some((e) => e.type === "user_turn_retracted"));
  await sleep(300);
  assert.equal(relay.events.filter((e) => e.type === "tts_text").length, ttsBefore, "nothing is spoken for [WAIT]");
  relay.speak(2000);
  await relay.until(() => relay.logs().includes("MOCK_LLM_CALL 2"));
  const second = relay.logs().split("MOCK_LLM_CALL 2")[1].split("\n")[0];
  assert.match(second, /good example of is\.? um Basically deadlock/);
});

test("barging in on a reply merges the fragment that drew it and forgets the reply", { timeout: 25_000 }, async (t) => {
  const relay = await startRelay(t, { SARVAM_INCOMPLETE_FINAL_COALESCE_MS: "2500" }, { ackOnlyGreeting: true });
  const ttsBefore = relay.events.filter((e) => e.type === "tts_text").length;
  relay.speak(1000);
  // The reply to the fragment starts playing; its playback is never acknowledged, so it is still on.
  await relay.until(() => relay.events.filter((e) => e.type === "tts_text").length > ttsBefore);
  relay.speak(2000);
  await relay.until(() => relay.logs().includes("Barge-in detected via ASR"));
  await relay.until(() => relay.events.some((e) => e.type === "user_turn_retracted"));
  await relay.until(() => relay.logs().includes("MOCK_LLM_CALL 2"));
  const second = relay.logs().split("MOCK_LLM_CALL 2")[1].split("\n")[0];
  assert.match(second, /good example of is\.? um Basically deadlock/);
  assert.equal((second.match(/Participant:/g) ?? []).length, 1, second);
  assert.equal(second.includes("How would you prevent it"), false, "the interrupted reply is not in history");
});

test("a bare speech start during generation (cough) neither retracts nor drops the reply", { timeout: 25_000 }, async (t) => {
  const relay = await startRelay(t, { MOCK_LLM_DELAY_MS: "1500", SARVAM_INCOMPLETE_FINAL_COALESCE_MS: "2500" });
  const ttsBefore = relay.events.filter((e) => e.type === "tts_text").length;
  relay.speak(1000);
  await relay.until(() => relay.logs().includes("MOCK_LLM_CALL 1"));
  relay.speak(3000);
  await relay.until(() => relay.events.filter((e) => e.type === "tts_text").length > ttsBefore);
  assert.equal(relay.events.some((e) => e.type === "user_turn_retracted"), false, relay.logs());
  assert.equal(relay.logs().includes("MOCK_LLM_ABORTED"), false);
});

test("a bare speech start postpones the [WAIT] nudge instead of cancelling it", { timeout: 25_000 }, async (t) => {
  const relay = await startRelay(t, {
    MOCK_LLM_REPLY: "[WAIT]", SARVAM_INCOMPLETE_FINAL_COALESCE_MS: "2500", SARVAM_WAIT_NUDGE_MS: "1500",
  });
  relay.speak(1000);
  await relay.until(() => relay.logs().includes("Model chose [WAIT]"));
  relay.speak(3000);
  await relay.until(() => relay.logs().includes("nudging"), 10_000);
  await relay.until(() => relay.logs().includes("MOCK_LLM_CALL 2"));
  const second = relay.logs().split("MOCK_LLM_CALL 2")[1].split("\n")[0];
  assert.match(second, /^ wait=false/, "the nudge never offers [WAIT]");
});

test("typed chat is never offered [WAIT]", { timeout: 25_000 }, async (t) => {
  const relay = await startRelay(t);
  relay.send({ type: "text_input", content: "so basically I'd use a hashmap and", source: "chat" });
  await relay.until(() => relay.logs().includes("MOCK_LLM_CALL 1"));
  const first = relay.logs().split("MOCK_LLM_CALL 1")[1].split("\n")[0];
  assert.match(first, /^ wait=false/);
});

test("a barge-in late in playback keeps the reply and the answered turn", { timeout: 25_000 }, async (t) => {
  const relay = await startRelay(t, { SARVAM_INCOMPLETE_FINAL_COALESCE_MS: "2500", SARVAM_EARLY_BARGE_IN_MS: "1" }, { ackOnlyGreeting: true });
  const ttsBefore = relay.events.filter((e) => e.type === "tts_text").length;
  relay.speak(1000);
  await relay.until(() => relay.events.filter((e) => e.type === "tts_text").length > ttsBefore);
  await sleep(50);
  relay.speak(2000);
  await relay.until(() => relay.logs().includes("Barge-in detected via ASR"));
  await relay.until(() => relay.logs().includes("MOCK_LLM_CALL 2"));
  assert.equal(relay.events.some((e) => e.type === "user_turn_retracted"), false, relay.logs());
  const second = relay.logs().split("MOCK_LLM_CALL 2")[1].split("\n")[0];
  assert.equal((second.match(/Participant:/g) ?? []).length, 2, second);
});
