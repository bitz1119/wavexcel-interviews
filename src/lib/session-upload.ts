/**
 * Shared validation for interview media uploads (recordings and screenshots).
 *
 * Used by the classic multipart route (`/api/session/upload`) and the direct
 * signed-upload routes (`/api/session/upload/signed` + `/complete`), so both
 * paths accept exactly the same files.
 */

export type SessionUploadType = "recording" | "screenshot";

export const SESSION_UPLOAD_MAX_BYTES: Record<SessionUploadType, number> = {
  recording: 200 * 1024 * 1024,
  screenshot: 8 * 1024 * 1024,
};

export const SESSION_UPLOAD_ALLOWED_TYPES: Record<SessionUploadType, RegExp> = {
  recording: /^(audio\/(webm|mp4|m4a|x-m4a|mpeg|ogg|wav)|video\/(webm|mp4))(;.*)?$/i,
  screenshot: /^image\/(jpeg|png|webp)$/i,
};

const SAFE_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Signed playback URLs for uploaded media last one year. */
export const SESSION_MEDIA_URL_TTL_SECONDS = 60 * 60 * 24 * 365;

export function isSessionUploadType(value: unknown): value is SessionUploadType {
  return value === "recording" || value === "screenshot";
}

export function isSafeUploadFilename(filename: string): boolean {
  return SAFE_FILENAME.test(filename) && !filename.includes("..");
}

export function sessionUploadBucket(type: SessionUploadType): "recordings" | "screenshots" {
  return type === "recording" ? "recordings" : "screenshots";
}

/** Content type stored with the object: the declared type without codec parameters, or a sensible default. */
export function storedContentType(type: SessionUploadType, declared: string | null | undefined): string {
  if (declared) return declared.split(";")[0]!.trim();
  return type === "recording" ? "audio/webm" : "image/jpeg";
}

export function defaultUploadExtension(type: SessionUploadType, declared: string | null | undefined): string {
  if (type === "screenshot") return "jpg";
  return declared?.includes("mp4") || declared?.includes("m4a") ? "m4a" : "webm";
}

/** Every object for a session lives under `<sessionId>/`. */
export function sessionStoragePath(sessionId: string, filename: string): string {
  return `${sessionId}/${filename}`;
}

/**
 * Checks that `path` is `<sessionId>/<safe filename>` for this session, so a
 * client can only finalize objects inside its own session folder.
 */
export function isSessionStoragePath(sessionId: string, path: string): boolean {
  const prefix = `${sessionId}/`;
  if (!path.startsWith(prefix)) return false;
  return isSafeUploadFilename(path.slice(prefix.length));
}

export type SignedUploadRequest = {
  sessionId: string;
  type: SessionUploadType;
  filename: string;
  contentType: string | null;
  size: number;
};

/** Validates the JSON body for `/api/session/upload/signed`. Returns an error message or the parsed request. */
export function parseSignedUploadRequest(body: unknown): { error: string; status: number } | { value: SignedUploadRequest } {
  if (!body || typeof body !== "object") return { error: "Invalid request body", status: 400 };
  const b = body as Record<string, unknown>;

  const sessionId = typeof b.sessionId === "string" ? b.sessionId : "";
  if (!UUID.test(sessionId)) return { error: "Invalid sessionId", status: 400 };

  if (!isSessionUploadType(b.type)) {
    return { error: 'type must be "recording" or "screenshot"', status: 400 };
  }
  const type = b.type;

  const filename = typeof b.filename === "string" ? b.filename : "";
  if (!isSafeUploadFilename(filename)) return { error: "Invalid filename", status: 400 };

  const size = typeof b.size === "number" && Number.isFinite(b.size) ? b.size : -1;
  if (size <= 0) return { error: "Invalid size", status: 400 };
  if (size > SESSION_UPLOAD_MAX_BYTES[type]) return { error: "File too large", status: 413 };

  const contentType = typeof b.contentType === "string" && b.contentType ? b.contentType : null;
  if (contentType && !SESSION_UPLOAD_ALLOWED_TYPES[type].test(contentType)) {
    return { error: "Unsupported file type", status: 415 };
  }

  return { value: { sessionId, type, filename, contentType, size } };
}
