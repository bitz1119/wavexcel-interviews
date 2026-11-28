"use client";

import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useAppLocale } from "@/components/app-locale-provider";
import { PortalOverviewView } from "@/components/student/portal-overview";
import { VerifyEmailCard } from "@/components/student/verify-email-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { trpc } from "@/lib/trpc/client";

function CenteredMessage({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}

export default function StudentPortalPage() {
  const { t } = useAppLocale();
  const utils = trpc.useUtils();
  const me = trpc.student.me.useQuery(undefined, { retry: 1 });
  const ready = !!me.data?.isStudentAccount && !!me.data.verified;
  const overview = trpc.student.overview.useQuery(undefined, {
    enabled: ready,
    retry: 1,
  });

  if (me.isLoading) {
    return (
      <CenteredMessage>
        <Loader2 className="h-5 w-5 animate-spin" />
        {t("portal.loading")}
      </CenteredMessage>
    );
  }

  if (me.error || !me.data) {
    return (
      <CenteredMessage>
        {t("portal.loadError")}
        <Button variant="outline" size="sm" onClick={() => me.refetch()}>
          {t("portal.retry")}
        </Button>
      </CenteredMessage>
    );
  }

  if (!me.data.isStudentAccount) {
    return (
      <Card className="mx-auto max-w-md text-center">
        <CardHeader>
          <CardTitle className="font-heading text-xl">{t("portal.notStudent.title")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-muted-foreground">
          <p>{t("portal.notStudent.body")}</p>
          <Button asChild>
            <Link href="/dashboard">{t("portal.notStudent.cta")}</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (!me.data.verified) {
    return (
      <VerifyEmailCard
        email={me.data.email ?? ""}
        onVerified={() => {
          void utils.student.me.invalidate();
        }}
      />
    );
  }

  const firstName = me.data.name?.trim().split(/\s+/)[0];

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="font-heading text-2xl font-semibold sm:text-3xl">
          {firstName ? t("portal.greeting", { name: firstName }) : t("portal.greetingNoName")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("portal.subtitle")}</p>
      </div>

      {overview.isLoading ? (
        <CenteredMessage>
          <Loader2 className="h-5 w-5 animate-spin" />
          {t("portal.loading")}
        </CenteredMessage>
      ) : overview.error || !overview.data ? (
        <CenteredMessage>
          {t("portal.loadError")}
          <Button variant="outline" size="sm" onClick={() => overview.refetch()}>
            {t("portal.retry")}
          </Button>
        </CenteredMessage>
      ) : (
        <PortalOverviewView data={overview.data} email={me.data.email ?? ""} />
      )}
    </div>
  );
}

