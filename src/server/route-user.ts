
import { createClient } from "@/lib/supabase/server";

/** Signed-in dashboard user for a route handler, or null for anonymous (student) requests. */
export async function getRouteUser(): Promise<{ id: string } | null> {
  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getUser();
    return data.user ? { id: data.user.id } : null;
  } catch {
    return null;
  }
}
