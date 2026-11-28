import { NextResponse } from "next/server";
import { createLogger } from "@/lib/logger";
import { publicRateLimit } from "@/lib/public-rate-limit";
import {
  SESSION_MEDIA_URL_TTL_SECONDS,
  isSessionStoragePath,
  isSessionUploadType,
  sessionUploadBucket,
} from "@/lib/session-upload";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getRouteUser } from "@/server/route-user";
import { sessionAccessError } from "@/server/session-access";

const log = createLogger("api/session/upload/complete");

/**
 * Step 2 of a direct upload (see `/api/session/upload/signed`): checks the
 * object exists in this session's folder and returns a signed playback URL,
 * in the same shape as `/api/session/upload`.
 *
 * JSON body: { sessionId, type: "recording" | "screenshot", path }
 */
export async function POST(req: Request) {
  const limited = publicRateLimit(req, "session-upload-complete", 60);
  if (limited) return limited;

  let body: Record<string, unknown>;
  try {
    const raw: unknown = await req.json();
    if (!raw || typeof raw !== "object") throw new Error("not an object");
    body = raw as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { sessionId, type, path } = body;
  if (!isSessionUploadType(type)) {
    return NextResponse.json({ error: 'type must be "recording" or "screenshot"' }, { status: 400 });
  }

  const denied = await sessionAccessError(sessionId, await getRouteUser());
  if (denied) return denied;

  if (typeof path !== "string" || !isSessionStoragePath(sessionId as string, path)) {
    return NextResponse.json({ error: "Invalid path" }, { status: 400 });
  }

  const bucket = sessionUploadBucket(type);
  try {
    // Signing fails when the object does not exist, so this also confirms the upload landed.
    const { data, error } = await supabaseAdmin.storage
      .from(bucket)
      .createSignedUrl(path, SESSION_MEDIA_URL_TTL_SECONDS);

    if (error || !data?.signedUrl) {
      log.warn("Upload not found or not signable:", bucket, path, error);
      return NextResponse.json({ error: "Upload not found" }, { status: 404 });
    }

    return NextResponse.json({ url: data.signedUrl, path, bucket });
  } catch (err) {
    log.error("Unexpected error:", err);
    return NextResponse.json({ error: "Could not finish upload" }, { status: 500 });
  }
}
