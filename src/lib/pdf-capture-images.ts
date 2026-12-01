/**
 * Makes cross-origin images (signed Storage links for screenshots, whiteboards, avatars)
 * drawable by html2canvas.
 *
 * The page loads them as plain <img> (no CORS), so the browser caches a response without
 * Access-Control-Allow-Origin; Storage only sends that header when asked and does not
 * send `Vary: Origin`. When html2canvas re-requests the image in CORS mode the cached copy
 * can be reused and rejected, and the image comes out blank in the PDF.
 *
 * Instead, fetch each image fresh in CORS mode (bypassing the cache), turn it into a
 * data: URL, and swap that into html2canvas's private clone of the page. The visible
 * page is never changed.
 */

function isCrossOriginHttpUrl(src: string, pageOrigin: string): boolean {
  try {
    const url = new URL(src, pageOrigin);
    return (url.protocol === "http:" || url.protocol === "https:") && url.origin !== pageOrigin;
  } catch {
    return false;
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** src → data: URL for every cross-origin image under `root` that could be fetched. */
export async function inlineCrossOriginImages(
  root: HTMLElement,
  options: { fetchImpl?: typeof fetch; pageOrigin?: string } = {},
): Promise<Map<string, string>> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const pageOrigin = options.pageOrigin ?? window.location.origin;
  const sources = new Set<string>();
  root.querySelectorAll("img").forEach((img) => {
    const src = img.currentSrc || img.src;
    if (src && isCrossOriginHttpUrl(src, pageOrigin)) sources.add(src);
  });

  const inlined = new Map<string, string>();
  await Promise.all(
    [...sources].map(async (src) => {
      try {
        const res = await fetchImpl(src, { mode: "cors", cache: "no-store", credentials: "omit" });
        if (!res.ok) return;
        inlined.set(src, await blobToDataUrl(await res.blob()));
      } catch {
        // Leave the original src; html2canvas will try its own CORS load.
      }
    }),
  );
  return inlined;
}

/** Point the clone's images at the inlined data URLs (use from html2canvas `onclone`). */
export function applyInlinedImages(clonedDoc: Document, inlined: Map<string, string>): void {
  if (inlined.size === 0) return;
  clonedDoc.querySelectorAll("img").forEach((img) => {
    const data = inlined.get(img.currentSrc || img.src) ?? inlined.get(img.getAttribute("src") ?? "");
    if (data) {
      img.removeAttribute("srcset");
      img.src = data;
    }
  });
}
