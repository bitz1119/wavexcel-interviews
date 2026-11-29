import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  asrFinalCoalesceClass,
  createProviderSpeechState,
  noteProviderSpeechEvent,
  providerSpeechHolding,
} from "../server/voice-relay-helpers";

test("answers that start with 'yeah' or 'hello' are not treated as finished replies", () => {
  // Real transcripts from the Sarvam relay where the interviewer answered mid-sentence.
  assert.equal(asrFinalCoalesceClass("Hello, yeah. What I am saying basically."), "normal");
  assert.equal(asrFinalCoalesceClass("Yeah Turn current state from flowing natural."), "normal");
  assert.equal(asrFinalCoalesceClass("Okay so first we create a table."), "normal");
  assert.equal(asrFinalCoalesceClass("No, I think the answer is"), "normal");
});

test("bare acknowledgements and short questions still get the quick response", () => {
  for (const reply of ["Yes.", "Yeah.", "Okay, sure.", "No.", "Hello?", "Haan ji.", "Thank you.", "Yes yes, ready."]) {
    assert.equal(asrFinalCoalesceClass(reply), "short", reply);
  }
  assert.equal(asrFinalCoalesceClass("Can you repeat the question?"), "short");
});

test("long answers get the long window", () => {
  const long = "So in my last project I built the backend with Node and Postgres and I also handled the deployment pipeline";
  assert.equal(asrFinalCoalesceClass(long), "long");
});

test("provider speech start holds the turn until that utterance's final arrives", () => {
  const opts = { finalGraceMs: 2_500, maxHoldMs: 30_000 };
  const s = createProviderSpeechState();
  assert.equal(providerSpeechHolding(s, 0, opts), false, "idle");

  noteProviderSpeechEvent(s, { type: "start", utteranceIdx: 1 }, 1_000);
  assert.equal(providerSpeechHolding(s, 5_000, opts), true, "speaking");

  // A late final for the earlier utterance does not release the new one.
  noteProviderSpeechEvent(s, { type: "final", utteranceIdx: 0 }, 5_100);
  assert.equal(providerSpeechHolding(s, 5_200, opts), true);

  noteProviderSpeechEvent(s, { type: "end", utteranceIdx: 1 }, 6_000);
  assert.equal(providerSpeechHolding(s, 7_000, opts), true, "waiting for the transcript");

  noteProviderSpeechEvent(s, { type: "final", utteranceIdx: 1 }, 7_200);
  assert.equal(providerSpeechHolding(s, 7_300, opts), false, "transcript arrived");
});

test("provider speech hold is bounded when events go missing", () => {
  const opts = { finalGraceMs: 2_500, maxHoldMs: 30_000 };
  const ended = createProviderSpeechState();
  noteProviderSpeechEvent(ended, { type: "start", utteranceIdx: 0 }, 0);
  noteProviderSpeechEvent(ended, { type: "end", utteranceIdx: 0 }, 1_000);
  assert.equal(providerSpeechHolding(ended, 3_400, opts), true);
  assert.equal(providerSpeechHolding(ended, 3_600, opts), false, "no final: released after the grace period");

  const neverEnded = createProviderSpeechState();
  noteProviderSpeechEvent(neverEnded, { type: "start", utteranceIdx: 0 }, 0);
  assert.equal(providerSpeechHolding(neverEnded, 29_000, opts), true);
  assert.equal(providerSpeechHolding(neverEnded, 30_001, opts), false, "no end or final: released at the cap");
});

test("relay keeps VAD-only packets out of the transcript tracker and holds pending turns", () => {
  const relay = readFileSync("server/voice-relay.ts", "utf8");
  // The interview handler must consume speech events before deriveAsrSessionUpdate,
  // where an empty packet reads as a provider retraction.
  const handler = relay.indexOf("handleProviderSpeechEvent(resp.speechEvent)");
  const derive = relay.lastIndexOf("deriveAsrSessionUpdate(asrSession, resp");
  assert.ok(handler > 0 && derive > handler, "speech events handled before the session tracker");
  assert.match(relay, /if \(isProviderSpeechHolding\(\)\) \{[\s\S]{0,400}flushPendingAsrFinal/);
  assert.doesNotMatch(relay, /\\b\(\?:yes\|yeah\|yep\|no\|okay\|ok\|hello\|hi\)\\b/, "old substring heuristic removed");
});
