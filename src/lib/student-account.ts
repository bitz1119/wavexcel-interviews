import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** True when the user signed up through the student registration page. */
export async function isStudentAccount(userId: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("student_accounts")
    .select('"userId"')
    .eq("userId", userId)
    .maybeSingle();
  return !!data;
}
