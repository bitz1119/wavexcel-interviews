import { createLogger } from "@/lib/logger";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { NextResponse } from "next/server";
import { publicRateLimit } from "@/lib/public-rate-limit";
import { getRouteUser } from "@/server/route-user";
import { sessionAccessError } from "@/server/session-access";
import {
  SESSION_MEDIA_URL_TTL_SECONDS,
  SESSION_UPLOAD_ALLOWED_TYPES,
  SESSION_UPLOAD_MAX_BYTES,
  defaultUploadExtension,
  isSafeUploadFilename,
  sessionStoragePath,
  sessionUploadBucket,
  storedContentType,
} from "@/lib/session-upload";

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
const MAX_BYTES = SESSION_UPLOAD_MAX_BYTES;
const ALLOWED_TYPES = SESSION_UPLOAD_ALLOWED_TYPES;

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
    if (filename && !isSafeUploadFilename(filename)) {
      return NextResponse.json({ error: "Invalid filename" }, { status: 400 });
    }

    const bucket = sessionUploadBucket(type);
    const storagePath = sessionStoragePath(
      sessionId,
      filename || `${Date.now()}.${defaultUploadExtension(type, file.type)}`,
    );

    const buffer = Buffer.from(await file.arrayBuffer());

    const { error: uploadError } = await supabaseAdmin.storage
      .from(bucket)
      .upload(storagePath, buffer, {
        contentType: storedContentType(type, file.type),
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
      .createSignedUrl(storagePath, SESSION_MEDIA_URL_TTL_SECONDS);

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
