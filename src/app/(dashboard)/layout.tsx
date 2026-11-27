import { DashboardShell } from "@/components/layout/sidebar";
import { isStudentAccount } from "@/lib/student-account";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";

export default async function DashboardLayout({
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

  // Students have no organization; their home is the student portal.
  if (await isStudentAccount(user.id)) {
    redirect("/student");
  }

  return <DashboardShell>{children}</DashboardShell>;
}
