import { NextResponse } from "next/server";
import { createLogger } from "@/lib/logger";
import { normalizeEmail } from "@/lib/student-portal";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const log = createLogger("api/student/verify");

/**
 * POST /api/student/verify  { nonce }
 *
 * Confirms a student owns their account email before the portal shows any
 * interview invited to that address. The student first requests a code with
 * POST /api/auth/send-verification (Supabase reauthentication email); this
 * route consumes it. This works even where Supabase email confirmation is
 * off, which would otherwise let anyone register with a classmate's email.
 */
export async function POST(request: Request) {
  let nonce: unknown;
  try {
    ({ nonce } = await request.json());
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (typeof nonce !== "string" || !/^\d{6}$/.test(nonce.trim())) {
    return NextResponse.json(
      { error: "Enter the 6-digit code from your email." },
      { status: 400 },
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const email = normalizeEmail(user.email);
  if (!email) {
    return NextResponse.json({ error: "Your account has no email." }, { status: 400 });
  }

  const { data: account } = await supabaseAdmin
    .from("student_accounts")
    .select('"userId"')
    .eq("userId", user.id)
    .maybeSingle();
  if (!account) {
    return NextResponse.json(
      { error: "This is not a student account." },
      { status: 403 },
    );
  }

  // Consumes the reauthentication nonce; fails if it is wrong or expired.
  const { error: verifyError } = await supabase.auth.updateUser({
    nonce: nonce.trim(),
    data: { student_portal_verified_at: new Date().toISOString() },
  });
  if (verifyError) {
    return NextResponse.json({ error: verifyError.message }, { status: 400 });
  }

  const { error: saveError } = await supabaseAdmin
    .from("student_accounts")
    .update({ verifiedEmail: email, verifiedAt: new Date().toISOString() })
    .eq("userId", user.id);
  if (saveError) {
    log.error("Failed to save student verification", {
      userId: user.id,
      error: saveError.message,
    });
    return NextResponse.json({ error: "Could not save verification." }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
