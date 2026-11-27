import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PortalShell } from "@/components/student/portal-shell";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Student portal · WaveXcel",
  robots: { index: false, follow: false },
};

export default async function StudentLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  return <PortalShell>{children}</PortalShell>;
}
