import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { applyInlinedImages, inlineCrossOriginImages } from "../src/lib/pdf-capture-images";

// Node has Blob but no FileReader; a minimal stand-in for readAsDataURL.
class TestFileReader {
  result: string | null = null;
  error: Error | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readAsDataURL(blob: Blob) {
    void blob.arrayBuffer().then((buf) => {
      this.result = `data:${blob.type};base64,${Buffer.from(buf).toString("base64")}`;
      this.onload?.();
    });
  }
}
(globalThis as unknown as { FileReader: typeof TestFileReader }).FileReader = TestFileReader;

type FakeImg = { src: string; currentSrc: string; attrs: Record<string, string> } & {
  getAttribute(name: string): string | null;
  removeAttribute(name: string): void;
};

function img(src: string): FakeImg {
  return {
    src,
    currentSrc: src,
    attrs: { src, srcset: "x 2x" },
    getAttribute(name) { return this.attrs[name] ?? null; },
    removeAttribute(name) { delete this.attrs[name]; },
  };
}

const ORIGIN = "https://wavexcel.com";
const SHOT = "https://api.wavexcel.com/storage/v1/object/sign/screenshots/s/1-camera.jpg?token=t";
const BROKEN = "https://api.wavexcel.com/storage/v1/object/sign/screenshots/s/gone.jpg?token=t";

test("cross-origin report images are fetched fresh in CORS mode and inlined", async () => {
  const imgs = [img(SHOT), img(`${ORIGIN}/logo.png`), img("data:image/png;base64,AAAA"), img(BROKEN), img(SHOT)];
  const root = { querySelectorAll: () => imgs } as unknown as HTMLElement;
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url === BROKEN) return new Response(null, { status: 404 });
    return new Response(new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }));
  }) as unknown as typeof fetch;

  const inlined = await inlineCrossOriginImages(root, { fetchImpl, pageOrigin: ORIGIN });

  assert.deepEqual(calls.map((c) => c.url).sort(), [BROKEN, SHOT].sort(), "same-origin and data: images are skipped; duplicates fetched once");
  for (const c of calls) {
    assert.equal(c.init?.mode, "cors");
    assert.equal(c.init?.cache, "no-store", "must bypass the non-CORS cached copy");
  }
  assert.equal(inlined.get(SHOT), "data:image/jpeg;base64,AQID");
  assert.equal(inlined.has(BROKEN), false, "failed fetches keep the original src");
});

test("inlined images are applied to html2canvas's clone, not the page", () => {
  const cloneImgs = [img(SHOT), img(BROKEN)];
  const clone = { querySelectorAll: () => cloneImgs } as unknown as Document;
  applyInlinedImages(clone, new Map([[SHOT, "data:image/jpeg;base64,AQID"]]));
  assert.equal(cloneImgs[0].src, "data:image/jpeg;base64,AQID");
  assert.equal(cloneImgs[0].getAttribute("srcset"), null, "srcset removed so the data URL is used");
  assert.equal(cloneImgs[1].src, BROKEN);
});

test("report export inlines images, and PDF mode drops shadows and draws text letter by letter", () => {
  const results = readFileSync("src/components/interview/interview-results.tsx", "utf8");
  assert.match(results, /inlineCrossOriginImages\(reportRef\.current\)/);
  assert.match(results, /onclone: \(clonedDoc: Document\) => applyInlinedImages\(clonedDoc, inlinedImages\)/);
  assert.match(results, /available in the online report/, "audio card shows a note instead of an empty player");

  const css = readFileSync("src/app/globals.css", "utf8");
  const rule = css.match(/\.pdf-capture,\s*\.pdf-capture \*\s*\{\s*box-shadow:[^}]*\}/)?.[0] ?? "";
  assert.match(rule, /box-shadow:\s*none\s*!important/);
  assert.match(rule, /letter-spacing:\s*0\.01px/);
});
