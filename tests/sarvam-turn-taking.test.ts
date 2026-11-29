import assert from "node:assert/strict";
import test from "node:test";

import * as relayLlm from "../server/relay-llm";
import { createSarvamAsrState, parseSarvamAsrResponse } from "../server/sarvam-asr";
import {
  asrCoalesceTargetMs,
  classifyAsrTurnTail,
  countFollowUpsSpent,
  isAcknowledgementOnlyLine,
  isConfirmedBargeIn,
  isLikelyTtsEcho,
  isUserSkipRequest,
} from "../server/voice-relay-helpers";
import { PROMPTS } from "../server/voice-relay-prompts";

const WINDOWS = { normalMs: 2_500, longMs: 3_500, ackMs: 1_000, incompleteMs: 4_500 };

test("turn tails from the production relay-sarvam log", () => {
  // Each of these committed as its own turn and drew a "take your time" reply.
  assert.equal(classifyAsrTurnTail("So, um, what I can think of good example of is."), "incomplete");
  assert.equal(classifyAsrTurnTail("What I am saying basically."), "incomplete");
  assert.equal(classifyAsrTurnTail("Hello, yeah. What I am saying basically."), "incomplete");
  assert.equal(classifyAsrTurnTail("um Basically you can."), "incomplete");
  assert.equal(classifyAsrTurnTail("Just."), "incomplete");
  assert.equal(classifyAsrTurnTail("The projected."), "incomplete");
});

test("filler, acknowledgements and complete answers", () => {
  assert.equal(classifyAsrTurnTail("Umm."), "filler_only");
  assert.equal(classifyAsrTurnTail("मैंने एक प्रोजेक्ट बनाया था जिसमें"), "incomplete");
  assert.equal(classifyAsrTurnTail("maine ek app banaya jisme"), "incomplete");
  assert.equal(classifyAsrTurnTail("Hmm, matlab."), "filler_only");
  assert.equal(classifyAsrTurnTail(""), "filler_only");
  assert.equal(classifyAsrTurnTail("Yes."), "ack");
  assert.equal(classifyAsrTurnTail("Yeah"), "ack");
  assert.equal(classifyAsrTurnTail("Haan ji."), "ack");
  assert.equal(classifyAsrTurnTail("Nahi."), "ack");
  assert.equal(classifyAsrTurnTail("Okay."), "ack");
  assert.equal(classifyAsrTurnTail("Can you repeat the question?"), "ack");
  assert.equal(classifyAsrTurnTail("That's all I know about deadlocks."), "complete");
  assert.equal(classifyAsrTurnTail("So the answer is that we use locks."), "complete");
  assert.equal(classifyAsrTurnTail("That is what it is."), "complete");
});

test("complete short answers, closers and declines are not fragments", () => {
  // These must keep a [NEXT] and must not wait the incomplete window.
  for (const text of ["That's it.", "Not really.", "Nothing else.", "Yes, definitely.", "Don't know.", "I don't know.",
    "पता नहीं।", "मालूम नहीं।", "Pata nahi."]) {
    assert.equal(classifyAsrTurnTail(text), "ack", text);
  }
  for (const text of ["Mutex locks.", "Polymorphism.", "Bubble sort.", "Python.", "Round robin.", "I like that.",
    "I agree with this.", "That's what I do.", "That is all I can think of.", "I would use locks and stuff like that.",
    "That's how I would approach this.", "Then we retry and so on.", "I'm not sure about that.", "I think so."]) {
    assert.equal(classifyAsrTurnTail(text), "complete", text);
  }
  // Bare one- or two-word answers still wait a little longer than a sentence (timing only).
  assert.equal(asrCoalesceTargetMs({ text: "Python.", ...WINDOWS }), 3_500);
  assert.equal(asrCoalesceTargetMs({ text: "That's it.", ...WINDOWS }), 1_000);
  assert.equal(classifyAsrTurnTail("So I think it's"), "incomplete");
});

test("trailing commas, connectors and thinking phrases are incomplete", () => {
  assert.equal(classifyAsrTurnTail("I used a mutex,"), "incomplete");
  assert.equal(classifyAsrTurnTail("We lock the first resource and."), "incomplete");
  assert.equal(classifyAsrTurnTail("A deadlock happens because."), "incomplete");
  assert.equal(classifyAsrTurnTail("Let me think."), "incomplete");
  assert.equal(classifyAsrTurnTail("Okay, one sec."), "incomplete");
  assert.equal(classifyAsrTurnTail("Ek minute, sochne do."), "incomplete");
  assert.equal(classifyAsrTurnTail("Deadlock ka matlab hai ki."), "incomplete");
});

test("coalesce target follows the turn tail", () => {
  assert.equal(asrCoalesceTargetMs({ text: "Yes.", ...WINDOWS }), 1_000);
  assert.equal(asrCoalesceTargetMs({ text: "So, um, what I can think of good example of is.", ...WINDOWS }), 4_500);
  assert.equal(asrCoalesceTargetMs({ text: "Umm.", ...WINDOWS }), 4_500);
  assert.equal(asrCoalesceTargetMs({ text: "That's all I know about deadlocks.", ...WINDOWS }), 2_500);
  const long = "A deadlock occurs when two or more threads each hold a resource the other needs and none of them can proceed further.";
  assert.equal(classifyAsrTurnTail(long), "complete");
  assert.equal(asrCoalesceTargetMs({ text: long, ...WINDOWS }), 3_500);
});

test("skip intent ignores move-on phrasing inside an answer", () => {
  assert.equal(isUserSkipRequest("then we move on to the critical section"), false);
  assert.equal(isUserSkipRequest("So I go to the next step and release the lock"), false);
  assert.equal(isUserSkipRequest("we visit the node and then the next question is how to free it"), false);
  assert.equal(isUserSkipRequest("Next question."), true);
  assert.equal(isUserSkipRequest("Okay, move on please."), true);
  assert.equal(isUserSkipRequest("Let's move on to the next question."), true);
  assert.equal(isUserSkipRequest("Can we skip this one?"), true);
  // The Seed path keeps its historical patterns.
  assert.equal(isUserSkipRequest("then we move on to the critical section", { legacyPatterns: true }), true);
});

test("acknowledgement-only interviewer lines do not spend the follow-up budget", () => {
  assert.equal(isAcknowledgementOnlyLine("Got it, thanks."), true);
  assert.equal(isAcknowledgementOnlyLine("How did you detect the deadlock?"), false);
  assert.equal(isAcknowledgementOnlyLine("Please walk me through the steps."), false);
  const transcript = [
    { role: "user" as const, text: "Deadlock is when two threads wait on each other." },
    { role: "assistant" as const, text: "Got it, thanks." },
    { role: "user" as const, text: "And it can be avoided with lock ordering." },
    { role: "assistant" as const, text: "How would you enforce lock ordering?" },
  ];
  assert.equal(countFollowUpsSpent({ transcript, userTurns: 2 }), 2);
  assert.equal(countFollowUpsSpent({ transcript, userTurns: 2, ignoreAcknowledgements: true }), 1);
});

test("barge-in needs real words that are not playback echo", () => {
  const spoken = "I hear you gathering your thoughts, so take all the time you need.";
  assert.equal(isLikelyTtsEcho("take all the time you need", spoken), true);
  assert.equal(isConfirmedBargeIn("take all the time you need", spoken), false);
  assert.equal(isConfirmedBargeIn("Just.", spoken), false);
  assert.equal(isConfirmedBargeIn("umm", spoken), false);
  assert.equal(isConfirmedBargeIn("wait", spoken), true);
  assert.equal(isConfirmedBargeIn("ruko", spoken), true);
  assert.equal(isConfirmedBargeIn("basically you can", "Take your time getting started."), true);
  // Backchannels are listening noises, not interruptions.
  for (const text of ["Yes yes", "Okay sure", "Right right", "Yeah yeah", "Haan ji"]) {
    assert.equal(isConfirmedBargeIn(text, "How would you detect a deadlock in production?"), false, text);
  }
  assert.equal(isConfirmedBargeIn("So I'd look at thread dumps", "How would you detect a deadlock in production?"), true);
  // Echo first, real speech last: judged on the newest words.
  assert.equal(isConfirmedBargeIn("take all the time deadlock prevention uses ordering", spoken), true);
});

test("Sarvam speech start is surfaced without a transcript", () => {
  const state = createSarvamAsrState();
  const response = parseSarvamAsrResponse(state, { event: "vad.speech_start", utterance_idx: 3 });
  assert.deepEqual(response?.speechEvent, { type: "start", utteranceIdx: 3 });
  assert.equal(response?.text, undefined);
});

test("the [WAIT] contract appears only when the relay offers it", () => {
  const params = {
    aiName: "Ava", title: "OS", qNum: 1, totalQs: 3, qText: "What is a deadlock?", qType: "OPEN_ENDED",
    choiceInstruction: "", history: "Participant: So, um, what I can think of good example of is.",
    followUpInstruction: "", nextToken: "[NEXT]", prevToken: "[PREV]", userTurns: 1,
  };
  const seed = PROMPTS.response.normal(params);
  assert.ok(!seed.en.includes("[WAIT]"));
  assert.ok(seed.en.includes("briefly acknowledge that and give them room to continue"));

  const sarvam = PROMPTS.response.normal({ ...params, waitToken: "[WAIT]" });
  assert.ok(sarvam.en.includes("output exactly [WAIT]"));
  assert.ok(sarvam.zh.includes("[WAIT]"));
  assert.ok(!sarvam.en.includes("briefly acknowledge that and give them room to continue"));
  assert.ok(sarvam.en.includes("COMPLETE answer that clearly declines to elaborate"));
  assert.ok(PROMPTS.choiceInstruction.coding("[NEXT]", "[PREV]", "[WAIT]").en.includes("Output exactly [WAIT]"));
  assert.ok(!PROMPTS.choiceInstruction.coding("[NEXT]", "[PREV]").en.includes("[WAIT]"));
});

test("an aborted relay LLM call rejects with AbortError and skips the fallback", async (t) => {
  const prev = {
    RELAY_LLM_PROVIDER: process.env.RELAY_LLM_PROVIDER,
    RELAY_LLM_API_KEY: process.env.RELAY_LLM_API_KEY,
    MINIMAX_API_KEY: process.env.MINIMAX_API_KEY,
  };
  process.env.RELAY_LLM_PROVIDER = "sarvam";
  process.env.RELAY_LLM_API_KEY = "s-test";
  process.env.MINIMAX_API_KEY = "m-test";
  relayLlm.resetRelayLlmCacheForTests();
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = ((_url: string, init?: RequestInit) => {
    calls++;
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        const err = new Error("aborted");
        err.name = "AbortError";
        reject(err);
      });
    });
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    relayLlm.resetRelayLlmCacheForTests();
  });

  const controller = new AbortController();
  const pending = relayLlm.callRelayLLM("prompt", 50, controller.signal);
  controller.abort();
  await assert.rejects(pending, (err: unknown) => relayLlm.isRelayLlmAbort(err));
  assert.equal(calls, 1);
});
