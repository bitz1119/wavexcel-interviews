"use client";

import { createLogger } from "@/lib/logger";
import type { SessionUploadType } from "@/lib/session-upload";
import { createClient } from "@/lib/supabase/client";

const log = createLogger("session-upload");

export type UploadedSessionMedia = { url: string; path: string; bucket: string };

/**
 * Uploads interview media straight from the browser to Supabase Storage:
 * the server issues a one-time token, the file goes directly to Supabase,
 * and the server then returns the playback URL.
 *
 * Large recordings therefore never pass through the app server (Vercel
 * rejects request bodies over about 4.5 MB). If the direct path fails, for
 * example on an older self-hosted Storage server, this falls back to the
 * classic multipart upload through `/api/session/upload`.
 */
export async function uploadSessionMedia(params: {
  sessionId: string;
  type: SessionUploadType;
  file: Blob;
  filename: string;
}): Promise<UploadedSessionMedia | null> {
  try {
    return await uploadDirect(params);
  } catch (err) {
    log.warn("Direct upload failed, falling back to server upload:", err);
  }
  return uploadViaServer(params);
}

async function uploadDirect({
  sessionId,
  type,
  file,
  filename,
}: {
  sessionId: string;
  type: SessionUploadType;
  file: Blob;
  filename: string;
}): Promise<UploadedSessionMedia> {
  const contentType = file.type || undefined;

  const signedRes = await fetch("/api/session/upload/signed", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId, type, filename, contentType, size: file.size }),
  });
  if (!signedRes.ok) throw new Error(`signed upload URL: HTTP ${signedRes.status}`);
  const signed = (await signedRes.json()) as { bucket: string; path: string; token: string };

  const { error } = await createClient()
    .storage.from(signed.bucket)
    .uploadToSignedUrl(signed.path, signed.token, file, {
      contentType: contentType?.split(";")[0],
      upsert: false,
    });
  if (error) throw error;

  const completeRes = await fetch("/api/session/upload/complete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId, type, path: signed.path }),
  });
  if (!completeRes.ok) throw new Error(`complete upload: HTTP ${completeRes.status}`);
  return (await completeRes.json()) as UploadedSessionMedia;
}

async function uploadViaServer({
  sessionId,
  type,
  file,
  filename,
}: {
  sessionId: string;
  type: SessionUploadType;
  file: Blob;
  filename: string;
}): Promise<UploadedSessionMedia | null> {
  const form = new FormData();
  form.append("file", file, filename);
  form.append("sessionId", sessionId);
  form.append("type", type);
  form.append("filename", filename);

  const res = await fetch("/api/session/upload", { method: "POST", body: form });
  if (!res.ok) {
    log.error("Server upload failed:", res.status);
    return null;
  }
  return (await res.json()) as UploadedSessionMedia;
}
