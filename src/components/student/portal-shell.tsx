"use client";

import { Loader2, LogOut } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useAppLocale } from "@/components/app-locale-provider";
import { LanguageSwitcher } from "@/components/language-switcher";
import { AuralLogo } from "@/components/ui/aural-logo";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";

export function PortalShell({ children }: { children: React.ReactNode }) {
  const { t } = useAppLocale();
  const [signingOut, setSigningOut] = useState(false);

  const signOut = async () => {
    setSigningOut(true);
    const supabase = createClient();
    try {
      await supabase.auth.signOut();
    } catch {
      await supabase.auth.signOut({ scope: "local" }).catch(() => {});
    }
    window.location.href = "/login";
  };

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-20 border-b bg-background/80 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4">
          <Link href="/student" className="flex min-w-0 items-center gap-2">
            <AuralLogo size={28} />
            <span className="truncate font-heading text-sm font-semibold">
              WaveXcel
              <span className="ml-1.5 font-normal text-muted-foreground">
                {t("portal.title")}
              </span>
            </span>
          </Link>
          <div className="flex shrink-0 items-center gap-2">
            <LanguageSwitcher compact />
            <Button
              variant="ghost"
              size="sm"
              onClick={signOut}
              disabled={signingOut}
              aria-label={t("portal.signOut")}
            >
              {signingOut ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <LogOut className="h-4 w-4" />
              )}
              <span className="ml-1.5 hidden sm:inline">{t("portal.signOut")}</span>
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6 sm:py-8">{children}</main>
    </div>
  );
}
