import { NextResponse } from "next/server";

import { demoRequestSchema } from "@/lib/demo-request";
import { createLogger } from "@/lib/logger";
import { publicRateLimit } from "@/lib/public-rate-limit";
import { supabaseAdmin } from "@/lib/supabase/admin";

const log = createLogger("api/demo-request");

/** Saves a "Book a demo" request from the public home page. */
export async function POST(req: Request) {
  const limited = publicRateLimit(req, "demo-request", 5, 10 * 60_000);
  if (limited) return limited;

  if (Number(req.headers.get("content-length") ?? 0) > 16_000) {
    return NextResponse.json({ error: "Request too large" }, { status: 413 });
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const parsed = demoRequestSchema.safeParse(raw);
  if (!parsed.success) {
    // A filled honeypot means a bot: pretend it worked so it doesn't retry.
    if ((raw as { website?: unknown } | null)?.website) return NextResponse.json({ ok: true });
    const first = parsed.error.issues[0];
    return NextResponse.json({ error: first?.message ?? "Please check the form", field: first?.path[0] }, { status: 400 });
  }

  const { name, email, phone, institution, role, studentCount, message } = parsed.data;
  const { error } = await supabaseAdmin.from("demo_requests").insert({
    name,
    email,
    phone: phone ?? null,
    institution,
    role: role ?? null,
    student_count: studentCount ?? null,
    message: message ?? null,
  });
  if (error) {
    log.error("Could not save demo request:", error.message);
    return NextResponse.json({ error: "Could not send your request. Please try again." }, { status: 500 });
  }
  log.info(`Demo request from ${institution}`);
  return NextResponse.json({ ok: true });
}
