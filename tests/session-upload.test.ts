import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  SESSION_UPLOAD_MAX_BYTES,
  isSafeUploadFilename,
  isSessionStoragePath,
  parseSignedUploadRequest,
  sessionStoragePath,
  sessionUploadBucket,
  storedContentType,
} from "../src/lib/session-upload";

const SESSION = "3f2b8c1e-9a4d-4e6f-8b2a-1c3d5e7f9a0b";
const OTHER = "11111111-2222-4333-8444-555555555555";

const valid = {
  sessionId: SESSION,
  type: "recording",
  filename: "recording-1700000000000.webm",
  contentType: "audio/webm;codecs=opus",
  size: 25 * 1024 * 1024,
};

test("parseSignedUploadRequest accepts a normal recording", () => {
  const parsed = parseSignedUploadRequest(valid);
  assert.ok("value" in parsed);
  assert.equal(parsed.value.type, "recording");
  assert.equal(parsed.value.size, valid.size);
});

test("parseSignedUploadRequest rejects bad session ids, types and filenames", () => {
  const cases: Array<[Record<string, unknown>, number]> = [
    [{ ...valid, sessionId: "not-a-uuid" }, 400],
    [{ ...valid, sessionId: `${SESSION}/../${OTHER}` }, 400],
    [{ ...valid, type: "whiteboard" }, 400],
    [{ ...valid, filename: "../escape.webm" }, 400],
    [{ ...valid, filename: "a/b.webm" }, 400],
    [{ ...valid, filename: ".hidden" }, 400],
    [{ ...valid, filename: "" }, 400],
    [{ ...valid, size: 0 }, 400],
    [{ ...valid, size: "10" }, 400],
    [{ ...valid, contentType: "text/html" }, 415],
    [{ ...valid, type: "screenshot", contentType: "audio/webm", filename: "x.jpg", size: 1000 }, 415],
  ];
  for (const [body, status] of cases) {
    const parsed = parseSignedUploadRequest(body);
    assert.ok("error" in parsed, `expected rejection for ${JSON.stringify(body)}`);
    assert.equal(parsed.status, status, JSON.stringify(body));
  }
  assert.ok("error" in parseSignedUploadRequest(null));
});

test("parseSignedUploadRequest enforces per-type size caps", () => {
  const tooBig = parseSignedUploadRequest({ ...valid, size: SESSION_UPLOAD_MAX_BYTES.recording + 1 });
  assert.ok("error" in tooBig && tooBig.status === 413);

  const bigScreenshot = parseSignedUploadRequest({
    sessionId: SESSION,
    type: "screenshot",
    filename: "shot.jpg",
    contentType: "image/jpeg",
    size: SESSION_UPLOAD_MAX_BYTES.screenshot + 1,
  });
  assert.ok("error" in bigScreenshot && bigScreenshot.status === 413);
});

test("isSessionStoragePath only allows files directly inside the session folder", () => {
  assert.equal(isSessionStoragePath(SESSION, sessionStoragePath(SESSION, "recording-1.webm")), true);
  assert.equal(isSessionStoragePath(SESSION, `${OTHER}/recording-1.webm`), false);
  assert.equal(isSessionStoragePath(SESSION, `${SESSION}/../${OTHER}/x.webm`), false);
  assert.equal(isSessionStoragePath(SESSION, `${SESSION}/nested/x.webm`), false);
  assert.equal(isSessionStoragePath(SESSION, `${SESSION}x/recording.webm`), false);
  assert.equal(isSessionStoragePath(SESSION, SESSION), false);
});

test("helpers map types to buckets and strip codec parameters", () => {
  assert.equal(sessionUploadBucket("recording"), "recordings");
  assert.equal(sessionUploadBucket("screenshot"), "screenshots");
  assert.equal(storedContentType("recording", "audio/webm;codecs=opus"), "audio/webm");
  assert.equal(storedContentType("recording", ""), "audio/webm");
  assert.equal(storedContentType("screenshot", null), "image/jpeg");
  assert.equal(isSafeUploadFilename("2026-11-28T10-00-00-000Z-camera.jpg"), true);
  assert.equal(isSafeUploadFilename("a..b.jpg"), false);
});

test("upload routes check session access before issuing tokens or URLs", () => {
  for (const file of [
    "src/app/api/session/upload/signed/route.ts",
    "src/app/api/session/upload/complete/route.ts",
  ]) {
    const src = readFileSync(file, "utf8");
    const access = src.indexOf("sessionAccessError(");
    const storage = src.indexOf("supabaseAdmin.storage");
    assert.ok(access > 0, `${file} must call sessionAccessError`);
    assert.ok(storage > access, `${file} must check access before touching storage`);
    assert.match(src, /publicRateLimit\(/, `${file} must be rate limited`);
  }
});

test("recording upload no longer posts the whole file through the app server", () => {
  const hook = readFileSync("src/hooks/use-interview-recording.ts", "utf8");
  assert.match(hook, /uploadSessionMedia\(\{[\s\S]*type: "recording"/);
});

test("slow AI routes declare maxDuration for serverless hosts", () => {
  for (const route of [
    "ai/chat",
    "ai/generate",
    "ai/refine",
    "ai/summarize",
    "ai/parse-resume",
    "prep/feedback",
    "prep/follow-up",
    "prep/hint",
    "voice/save",
  ]) {
    const src = readFileSync(`src/app/api/${route}/route.ts`, "utf8");
    assert.match(src, /^export const maxDuration = 300;$/m, route);
  }
});
