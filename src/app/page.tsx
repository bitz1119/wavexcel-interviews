import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { LandingPage } from "@/components/landing/landing-page";
import { isStudentAccount } from "@/lib/student-account";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: { absolute: "WaveXcel Interviews: AI mock interviews for colleges" },
  description:
    "AI mock interviews for every student in every subject: subject vivas, technical rounds and HR rounds by voice or chat, in English or Hindi, with a scorecard for every answer.",
  alternates: { canonical: "/" },
};

/** Signed-in users go to their workspace; everyone else sees the home page. */
export default async function RootPage() {
  let userId: string | null = null;
  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getUser();
    userId = data.user?.id ?? null;
  } catch {
    // Auth unreachable: still show the public home page.
  }

  if (userId) {
    redirect((await isStudentAccount(userId)) ? "/student" : "/dashboard");
  }

  return <LandingPage />;
}
