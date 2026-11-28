import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildPrepFeedbackPrompt } from "../src/lib/ai/prompts/prep";
import { buildInterviewerPrompt } from "../src/lib/ai/prompts/interviewer";
import {
  getLanguageKey,
  getMicTestMessage,
  getPositiveWords,
  getSpeechSynthesisLocale,
  isHindiLanguage,
  LANGUAGE_DISPLAY_NAME,
} from "../src/lib/i18n";
import { hi } from "../src/lib/locales/hi";
import { portalStrings } from "../src/lib/locales/portal";
import {
  detectAnswerLanguage,
  resolvePrepResponseLanguage,
} from "../src/lib/prep/answer-quality";
import { buildRelayTargets, isHindiVoiceLanguage } from "../src/lib/voice/relay-routing";

test("Hindi language codes and names resolve to the hi key", () => {
  for (const value of ["hi", "hi-IN", "HI", "Hindi", "Hindi (हिन्दी)", "हिन्दी", "हिंदी"]) {
    assert.equal(getLanguageKey(value), "hi", value);
    assert.equal(isHindiLanguage(value), true, value);
  }
  assert.equal(getLanguageKey("en"), "en");
  assert.equal(getLanguageKey("zh-CN"), "zh");
  // "hi" must not swallow unrelated codes.
  assert.equal(getLanguageKey("es"), "en");
  assert.equal(isHindiLanguage(undefined), false);
});

test("Hindi mic test speaks Hindi with a hi-IN voice and accepts Hindi confirmations", () => {
  assert.match(getMicTestMessage("hi"), /नमस्ते/);
  assert.equal(getSpeechSynthesisLocale("hi"), "hi-IN");
  const words = getPositiveWords("hi");
  assert.ok(words.includes("हाँ"));
  assert.ok(words.includes("yes"), "English confirmations still work");
  assert.match(LANGUAGE_DISPLAY_NAME.hi, /Hindi/);
});

test("answer language detection recognises Devanagari", () => {
  assert.equal(detectAnswerLanguage("मैंने डेटाबेस नॉर्मलाइज़ेशन पर काम किया"), "hi");
  assert.equal(detectAnswerLanguage("I normalised the database"), "en");
  assert.equal(detectAnswerLanguage("我做过数据库"), "zh");
  assert.equal(detectAnswerLanguage("ok"), null);
});

test("Hindi interviews coach in Hindi even for romanised Hinglish answers", () => {
  assert.equal(resolvePrepResponseLanguage("hi", "maine project mein React use kiya"), "hi");
  assert.equal(resolvePrepResponseLanguage("hi", "मैंने React इस्तेमाल किया"), "hi");
  assert.equal(resolvePrepResponseLanguage("hi"), "hi");
  // Unchanged behaviour for other interviews.
  assert.equal(resolvePrepResponseLanguage("en", "maine project mein React use kiya"), "en");
  assert.equal(resolvePrepResponseLanguage("en", "मैंने React इस्तेमाल किया"), "hi");
  assert.equal(resolvePrepResponseLanguage("zh"), "zh");
});

test("Hindi voice interviews start on the Azure relay and keep the primary as fallback", () => {
  assert.equal(isHindiVoiceLanguage("hi"), true);
  assert.equal(isHindiVoiceLanguage("en"), false);
  for (const primaryPreference of ["voice", "openai"] as const) {
    const targets = buildRelayTargets({
      language: "hi",
      primaryPreference,
      voiceRelayUrl: "ws://voice:8766",
      openAiRelayUrl: "ws://openai:8767",
    });
    assert.deepEqual(targets.map((t) => t.kind), ["openai", "voice"]);
  }
  const english = buildRelayTargets({
    language: "en",
    primaryPreference: "voice",
    voiceRelayUrl: "ws://voice:8766",
    openAiRelayUrl: "ws://openai:8767",
  });
  assert.deepEqual(english.map((t) => t.kind), ["voice", "openai"]);
});

function interviewFixture(language: string) {
  return {
    id: "i1",
    title: "DBMS mock",
    objective: null,
    aiName: "Wave",
    aiTone: "PROFESSIONAL",
    followUpDepth: "MODERATE",
    language,
    chatEnabled: true,
    voiceEnabled: false,
    videoEnabled: false,
    questions: [
      { id: "q1", text: "What is normalization?", type: "OPEN_ENDED", description: null, options: null },
    ],
  } as unknown as Parameters<typeof buildInterviewerPrompt>[0]["interview"];
}

test("chat interviewer prompt tells the model to speak Hindi only for Hindi interviews", () => {
  const [hindiSystem] = buildInterviewerPrompt({
    interview: interviewFixture("hi"),
    conversationHistory: [],
    currentQuestionIndex: 0,
  });
  assert.match(String(hindiSystem.content), /Hindi, written in Devanagari/);
  assert.match(String(hindiSystem.content), /\[NEXT_QUESTION\] and \[INTERVIEW_COMPLETE\] stay exactly/);

  const [englishSystem] = buildInterviewerPrompt({
    interview: interviewFixture("en"),
    conversationHistory: [],
    currentQuestionIndex: 0,
  });
  assert.doesNotMatch(String(englishSystem.content), /Devanagari/);
});

test("practice feedback prompt asks for Hindi feedback", () => {
  const messages = buildPrepFeedbackPrompt({
    interview: { title: "DBMS mock", language: "hi" },
    question: { text: "What is normalization?", type: "OPEN_ENDED" },
    answerText: "Normalization reduces redundancy",
    responseLanguage: "hi",
  } as unknown as Parameters<typeof buildPrepFeedbackPrompt>[0]);
  const text = messages.map((m) => (typeof m.content === "string" ? m.content : "")).join("\n");
  assert.match(text, /Hindi \(Devanagari script\)/);
});

function englishKeys(): string[] {
  const source = readFileSync(
    new URL("../src/components/app-locale-provider.tsx", import.meta.url),
    "utf8",
  );
  const start = source.indexOf("  en: {");
  const end = source.indexOf("\n  },\n  zh: {", start);
  assert.ok(start > 0 && end > start, "found the English table");
  return [...source.slice(start, end).matchAll(/^\s+"([^"]+)":/gm)].map((m) => m[1]);
}

test("Hindi UI table covers every English key with the same placeholders", () => {
  const keys = englishKeys();
  assert.ok(keys.length > 300);
  assert.deepEqual(Object.keys(hi).sort(), [...keys].sort());
  for (const key of keys) {
    assert.ok(hi[key].trim(), `${key} is empty`);
  }
});

test("portal strings exist in every locale with matching placeholders", () => {
  const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  const enKeys = Object.keys(portalStrings.en).sort();
  for (const locale of ["hi", "zh"] as const) {
    assert.deepEqual(Object.keys(portalStrings[locale]).sort(), enKeys, locale);
    for (const key of enKeys) {
      assert.deepEqual(
        placeholders(portalStrings[locale][key]),
        placeholders(portalStrings.en[key]),
        `${locale}:${key}`,
      );
    }
  }
});
