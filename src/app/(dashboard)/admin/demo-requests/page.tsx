import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { DemoRequestsView } from "@/components/admin/demo-requests-view";
import { isPlatformAdmin } from "@/lib/platform-admin";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Demo requests", robots: { index: false } };

/** Platform admins only (ADMIN_EMAILS); everyone else gets a 404. */
export default async function DemoRequestsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!isPlatformAdmin(user?.email)) notFound();
  return <DemoRequestsView />;
}
