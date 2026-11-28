import { NextResponse } from "next/server";
import { createLogger } from "@/lib/logger";
import { publicRateLimit } from "@/lib/public-rate-limit";
import {
  parseSignedUploadRequest,
  sessionStoragePath,
  sessionUploadBucket,
} from "@/lib/session-upload";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getRouteUser } from "@/server/route-user";
import { sessionAccessError } from "@/server/session-access";

const log = createLogger("api/session/upload/signed");

/**
 * Step 1 of a direct upload: returns a one-time Supabase Storage upload token
 * for `<sessionId>/<filename>`.
 *
 * The browser then sends the file straight to Supabase, so large recordings
 * never pass through this server. That keeps them under request-size limits
 * on hosts such as Vercel (about 4.5 MB per request). Step 2 is
 * `/api/session/upload/complete`, which returns the playback URL.
 *
 * JSON body: { sessionId, type: "recording" | "screenshot", filename, contentType, size }
 */
export async function POST(req: Request) {
  const limited = publicRateLimit(req, "session-upload", 60);
  if (limited) return limited;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = parseSignedUploadRequest(body);
  if ("error" in parsed) {
    return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  }
  const { sessionId, type, filename } = parsed.value;

  const denied = await sessionAccessError(sessionId, await getRouteUser());
  if (denied) return denied;

  const bucket = sessionUploadBucket(type);
  const path = sessionStoragePath(sessionId, filename);

  try {
    const { data, error } = await supabaseAdmin.storage
      .from(bucket)
      .createSignedUploadUrl(path);

    if (error || !data?.token) {
      log.error("Signed upload URL error:", bucket, error);
      return NextResponse.json({ error: "Could not prepare upload" }, { status: 500 });
    }

    return NextResponse.json({ bucket, path: data.path ?? path, token: data.token });
  } catch (err) {
    log.error("Unexpected error:", err);
    return NextResponse.json({ error: "Could not prepare upload" }, { status: 500 });
  }
}
