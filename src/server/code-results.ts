import { supabaseAdmin } from "@/lib/supabase/admin";
import { codeResultsForReport } from "@/lib/code-runner/report";

/** Test-case results of a session, as lines for the AI report prompt. */
export async function loadCodeResultsForReport(sessionId: string): Promise<string[]> {
  try {
    const { data } = await supabaseAdmin
      .from("sessions")
      .select("codeResults, interview:interviews!inner(questions(id, text, order))")
      .eq("id", sessionId)
      .order("order", { referencedTable: "interviews.questions", ascending: true })
      .single();
    const questions = (data?.interview as { questions?: Array<{ id: string; text: string; order: number }> } | null)
      ?.questions;
    return codeResultsForReport(data?.codeResults, questions);
  } catch {
    return [];
  }
}
