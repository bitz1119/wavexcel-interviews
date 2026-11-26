import { createLogger } from "@/lib/logger";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { NextResponse } from "next/server";
import { publicRateLimit } from "@/lib/public-rate-limit";
import { getRouteUser } from "@/server/route-user";
import { sessionAccessError } from "@/server/session-access";

const log = createLogger("api/session/upload");

/**
 * Upload a file (audio recording or screenshot) to Supabase Storage.
 *
 * Expects multipart FormData with:
 *   - file: Blob/File
 *   - sessionId: string
 *   - type: "recording" | "screenshot"
 *   - filename: string (optional, used as the storage path suffix)
 */
const MAX_BYTES = { recording: 200 * 1024 * 1024, screenshot: 8 * 1024 * 1024 } as const;
const ALLOWED_TYPES = {
  recording: /^(audio\/(webm|mp4|m4a|x-m4a|mpeg|ogg|wav)|video\/(webm|mp4))(;.*)?$/i,
  screenshot: /^image\/(jpeg|png|webp)$/i,
} as const;
const SAFE_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;

export async function POST(req: Request) {
  const limited = publicRateLimit(req, "session-upload", 60);
  if (limited) return limited;

  const declaredLength = Number(req.headers.get("content-length") ?? 0);
  if (declaredLength > MAX_BYTES.recording + 1024 * 1024) {
    return NextResponse.json({ error: "File too large" }, { status: 413 });
  }

  try {
    const formData = await req.formData();
    const file = formData.get("file") as Blob | null;
    const sessionId = formData.get("sessionId") as string | null;
    const type = formData.get("type") as string | null;
    const filename = formData.get("filename") as string | null;

    if (!file || !sessionId || !type) {
      return NextResponse.json(
        { error: "Missing required fields: file, sessionId, type" },
        { status: 400 },
      );
    }

    if (type !== "recording" && type !== "screenshot") {
      return NextResponse.json(
        { error: 'type must be "recording" or "screenshot"' },
        { status: 400 },
      );
    }

    const denied = await sessionAccessError(sessionId, await getRouteUser());
    if (denied) return denied;

    if (file.size > MAX_BYTES[type]) {
      return NextResponse.json({ error: "File too large" }, { status: 413 });
    }
    if (file.type && !ALLOWED_TYPES[type].test(file.type)) {
      return NextResponse.json({ error: "Unsupported file type" }, { status: 415 });
    }
    if (filename && (!SAFE_FILENAME.test(filename) || filename.includes(".."))) {
      return NextResponse.json({ error: "Invalid filename" }, { status: 400 });
    }

    const bucket = type === "recording" ? "recordings" : "screenshots";
    const defaultExt = type === "recording"
      ? (file.type?.includes("mp4") || file.type?.includes("m4a") ? "m4a" : "webm")
      : "jpg";
    const storagePath = `${sessionId}/${filename || `${Date.now()}.${defaultExt}`}`;

    const buffer = Buffer.from(await file.arrayBuffer());

    const defaultContentType = type === "recording"
      ? (file.type?.includes("mp4") ? "audio/mp4" : "audio/webm")
      : "image/jpeg";

    const { error: uploadError } = await supabaseAdmin.storage
      .from(bucket)
      .upload(storagePath, buffer, {
        contentType: file.type ? file.type.split(";")[0]! : defaultContentType,
        upsert: false,
      });

    if (uploadError) {
      log.error("Storage error:", bucket, uploadError);
      return NextResponse.json(
        { error: uploadError.message },
        { status: 500 },
      );
    }

    const { data: signedData, error: signedError } = await supabaseAdmin.storage
      .from(bucket)
      .createSignedUrl(storagePath, 60 * 60 * 24 * 365); // 1 year

    if (signedError || !signedData?.signedUrl) {
      log.error("Signed URL error:", bucket, signedError);
      return NextResponse.json(
        { error: "Failed to generate signed URL" },
        { status: 500 },
      );
    }

    return NextResponse.json({
      url: signedData.signedUrl,
      path: storagePath,
      bucket,
    });
  } catch (err) {
    log.error("Unexpected error:", err);
    return NextResponse.json(
      { error: "Upload failed" },
      { status: 500 },
    );
  }
}
