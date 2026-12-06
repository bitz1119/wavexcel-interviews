import { notFound, redirect } from "next/navigation";

import { isPlatformAdmin } from "@/lib/platform-admin";
import { createClient } from "@/lib/supabase/server";

/**
 * The header breadcrumb links "/admin". Demo requests is the only admin page,
 * so send platform admins there; everyone else gets the same 404 as the page itself.
 */
export default async function AdminIndexPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!isPlatformAdmin(user?.email)) notFound();
  redirect("/admin/demo-requests");
}
