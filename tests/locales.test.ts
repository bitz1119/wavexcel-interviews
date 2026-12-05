import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { LANGUAGES, interviewLanguageOptions } from "../src/lib/constants";

test("interface languages are English and Hindi only", () => {
  const provider = readFileSync("src/components/app-locale-provider.tsx", "utf8");
  assert.match(provider, /export const APP_LOCALES: readonly AppLocale\[\] = \["en", "hi"\];/);
  assert.doesNotMatch(provider, /fetch\("\/api\/locale"\)/, "no geo hint switching to Chinese");
  assert.doesNotMatch(provider, /startsWith\("zh"\)\) return "zh"/, "Chinese browsers are not switched to Chinese");
});

test("Chinese is not offered for new interviews but an existing one keeps it", () => {
  assert.equal(LANGUAGES.some((l) => (l.value as string) === "zh"), false);
  assert.equal(interviewLanguageOptions("en").some((l) => l.value === "zh"), false);
  assert.deepEqual(interviewLanguageOptions("zh").at(-1), { value: "zh", label: "Chinese (中文)" });
});

test("home page FAQ no longer promises Chinese", () => {
  const landing = readFileSync("src/components/landing/landing-page.tsx", "utf8");
  assert.doesNotMatch(landing, /Chinese/);
});
