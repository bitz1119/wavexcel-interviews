import { getAuthUser } from "@/lib/auth";
import { publicRateLimit } from "@/lib/public-rate-limit";
import { createLogger } from "@/lib/logger";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";

const log = createLogger("api/support");

const MAX_SUPPORT_FILES = 5;
const MAX_SUPPORT_FILE_BYTES = 5 * 1024 * 1024;
const MAX_SUPPORT_TOTAL_BYTES = MAX_SUPPORT_FILES * MAX_SUPPORT_FILE_BYTES + 256 * 1024;
const SUPPORT_FILE_TYPES = /^(image\/(png|jpeg|gif|webp)|application\/pdf)$/;

export async function POST(request: Request) {
  const user = await getAuthUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const limited = publicRateLimit(request, `support:${user.id}`, 5);
  if (limited) return limited;
  if (Number(request.headers.get("content-length") ?? 0) > MAX_SUPPORT_TOTAL_BYTES) {
    return NextResponse.json({ error: "Attachments too large" }, { status: 413 });
  }

  const formData = await request.formData();
  const type = formData.get("type") as string;
  const severity = formData.get("severity") as string;
  const topic = formData.get("topic") as string;
  const message = formData.get("message") as string;

  if (!message?.trim()) {
    return NextResponse.json(
      { error: "Message is required" },
      { status: 400 },
    );
  }

  const files = (formData.getAll("attachments") as File[]).filter((f) => typeof f === "object");
  if (
    files.length > MAX_SUPPORT_FILES ||
    files.some((f) => f.size > MAX_SUPPORT_FILE_BYTES || !SUPPORT_FILE_TYPES.test(f.type || ""))
  ) {
    return NextResponse.json(
      { error: `Up to ${MAX_SUPPORT_FILES} images or PDFs, 5 MB each` },
      { status: 400 },
    );
  }
  const supabase = await createClient();
  const uploadResults = await Promise.all(
    files
      .filter((file) => file.size > 0)
      .map(async (file) => {
        const ext = (file.name.split(".").pop() ?? "bin").replace(/[^A-Za-z0-9]/g, "").slice(0, 8) || "bin";
        const storagePath = `${user.id}/${crypto.randomUUID()}.${ext}`;
        const buffer = Buffer.from(await file.arrayBuffer());

        const { error: uploadError } = await supabase.storage
          .from("support-attachments")
          .upload(storagePath, buffer, {
            contentType: file.type,
            upsert: false,
          });

        if (uploadError) {
          log.error("Failed to upload attachment:", uploadError);
          return null;
        }
        return { name: file.name, path: storagePath, size: file.size };
      })
  );
  const storedAttachments = uploadResults.filter(
    (r): r is NonNullable<typeof r> => r !== null,
  );

  const { error } = await supabaseAdmin.from("support_tickets").insert({
    user_id: user.id,
    email: user.email,
    type,
    severity,
    topic,
    message,
    attachments: storedAttachments,
  });

  if (error) {
    log.error("Failed to create support ticket:", error);
    return NextResponse.json(
      { error: "Failed to submit support request" },
      { status: 500 },
    );
  }

  return NextResponse.json({ success: true });
}
