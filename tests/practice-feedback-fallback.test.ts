import assert from "node:assert/strict";
import test from "node:test";

import { GeminiProvider, isRetryableGeminiError } from "../src/lib/ai/providers/gemini";
import {
  buildCoachEchoFeedback,
  buildHeuristicFeedback,
  buildMetaPromptFeedback,
  buildNonSubstantiveFeedback,
} from "../src/lib/prep/answer-quality";

// The SDK error from the server log on 2026-12-01: the status only appears in the message.
const HIGH_DEMAND = new Error(
  '{"error":{"message":"{\\n  \\"error\\": {\\n    \\"code\\": 503,\\n    \\"message\\": \\"This model is currently experiencing high demand. Spikes in demand are usually temporary.\\"}}"}}',
);

function providerWith(streams: Array<() => AsyncIterable<{ text?: string }>>) {
  const provider = new GeminiProvider();
  provider.retryBaseMs = 1;
  let calls = 0;
  (provider as unknown as { client: unknown }).client = {
    models: {
      generateContentStream: async () => {
        const next = streams[calls++];
        if (!next) throw new Error("unexpected extra call");
        return next();
      },
    },
  };
  return { provider, calls: () => calls };
}

async function collect(iterable: AsyncIterable<string>) {
  let out = "";
  for await (const chunk of iterable) out += chunk;
  return out;
}

const params = { messages: [{ role: "user" as const, content: "hi" }] };

test("Gemini 'high demand' errors are retryable even when the code is only in the message", () => {
  assert.equal(isRetryableGeminiError(HIGH_DEMAND), true);
  assert.equal(isRetryableGeminiError({ status: 503 }), true);
  assert.equal(isRetryableGeminiError({ status: 400 }), false);
  assert.equal(isRetryableGeminiError(new Error("API key not valid")), false);
});

test("Gemini streaming retries a busy model before giving up", async () => {
  const { provider, calls } = providerWith([
    async function* () { throw HIGH_DEMAND; },
    async function* () { throw HIGH_DEMAND; },
    async function* () { yield { text: '{"score": 7' }; yield { text: "}" }; },
  ]);
  assert.equal(await collect(provider.streamResponse(params)), '{"score": 7}');
  assert.equal(calls(), 3);
});

test("Gemini streaming stops after 3 attempts and does not retry other errors", async () => {
  const busy = providerWith([
    async function* () { throw HIGH_DEMAND; },
    async function* () { throw HIGH_DEMAND; },
    async function* () { throw HIGH_DEMAND; },
  ]);
  await assert.rejects(collect(busy.provider.streamResponse(params)), /high demand/);
  assert.equal(busy.calls(), 3);

  const badKey = providerWith([async function* () { throw new Error("API key not valid"); }]);
  await assert.rejects(collect(badKey.provider.streamResponse(params)), /API key/);
  assert.equal(badKey.calls(), 1);
});

test("Gemini streaming never retries after text was sent, so replies are not duplicated", async () => {
  const { provider, calls } = providerWith([
    async function* () { yield { text: "partial " }; throw HIGH_DEMAND; },
  ]);
  let received = "";
  await assert.rejects(async () => {
    for await (const chunk of provider.streamResponse(params)) received += chunk;
  }, /high demand/);
  assert.equal(received, "partial ");
  assert.equal(calls(), 1);
});

test("fallback practice feedback fits any interview and says the AI was busy", () => {
  const answer =
    "A stack is a LIFO structure because the last element pushed is popped first. For example, in my project I used a stack for undo, and push and pop are O(1).";
  const feedback = buildHeuristicFeedback(answer, "en");
  assert.match(feedback.verdict, /^Quick check/);
  assert.match(feedback.summary, /AI coach was busy/);
  assert.ok(feedback.score >= 5 && feedback.score <= 9);

  const everything = JSON.stringify([
    feedback,
    buildHeuristicFeedback("Arrays are fast.", "en"),
    buildHeuristicFeedback(answer, "zh"),
    buildMetaPromptFeedback("en"),
    buildMetaPromptFeedback("zh"),
    buildCoachEchoFeedback("en"),
    buildCoachEchoFeedback("zh"),
    buildNonSubstantiveFeedback("hello can you hear me", "en"),
    buildNonSubstantiveFeedback("你好", "zh"),
  ]);
  for (const retail of [/beauty/i, /\bBA\b/, /brand/i, /customer/i, /sales/i, /美妆/, /顾客/, /客户/, /销售/]) {
    assert.doesNotMatch(everything, retail);
  }
});
