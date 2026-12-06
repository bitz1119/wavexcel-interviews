import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { mirrorBands, speechBands } from "../src/components/session/voice-wave";

const RATE = 24_000;
const FFT = 512;

test("silence draws a flat wave", () => {
  const bands = speechBands(new Uint8Array(FFT / 2), RATE, FFT, 12);
  assert.equal(bands.length, 12);
  assert.ok(bands.every((b) => b === 0));
});

test("speech fills every band, even where the voice has little energy", () => {
  const freq = new Uint8Array(FFT / 2);
  // Energy only around 300 Hz–1.5 kHz, as in a typical voice.
  for (let i = Math.floor(300 / (RATE / FFT)); i < Math.floor(1500 / (RATE / FFT)); i++) freq[i] = 220;
  const bands = speechBands(freq, RATE, FFT, 12);
  assert.ok(bands.every((b) => b > 0.2), `no holes: ${bands.map((b) => b.toFixed(2)).join(",")}`);
  assert.ok(Math.max(...bands) <= 1);
});

test("bands are mirrored around the centre bar", () => {
  const out = mirrorBands([1, 0.5, 0.2], 5);
  assert.deepEqual(out, [0.2, 0.5, 1, 0.5, 0.2]);
});

test("voice hook exposes analysers that only observe the audio", () => {
  const hook = readFileSync("src/hooks/use-voice.ts", "utf8");
  assert.match(hook, /source\.connect\(outputAnalyserRef\.current\.analyser\)/);
  assert.match(hook, /analyser\.connect\(ctx\.destination\)/, "AI audio still reaches the speakers");
  assert.match(hook, /source\.connect\(micAnalyser\)/);
  assert.doesNotMatch(hook, /micAnalyser\.connect\(/, "mic analyser must not route the mic to the speakers");
  assert.match(hook, /getAiAnalyser,\n\s+getMicAnalyser,/);
});
