"use client";

import { ArrowLeft, Loader2 } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useAppLocale } from "@/components/app-locale-provider";
import { StudentReportView } from "@/components/student/report-view";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { trpc } from "@/lib/trpc/client";

export default function StudentReportPage() {
  const params = useParams<{ sessionId: string }>();
  const sessionId = params?.sessionId ?? "";
  const { t } = useAppLocale();
  const report = trpc.student.report.useQuery(
    { sessionId },
    { enabled: !!sessionId, retry: false },
  );

  const back = (
    <Button asChild variant="ghost" size="sm" className="-ml-2">
      <Link href="/student">
        <ArrowLeft className="mr-1.5 h-4 w-4" />
        {t("portal.report.back")}
      </Link>
    </Button>
  );

  if (report.isLoading) {
    return (
      <div className="space-y-4">
        {back}
        <div className="flex min-h-[40vh] items-center justify-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" />
          {t("portal.loading")}
        </div>
      </div>
    );
  }

  if (report.error || !report.data) {
    const code = report.error?.data?.code;
    const message =
      code === "FORBIDDEN"
        ? t("portal.report.notShared")
        : code === "PRECONDITION_FAILED"
          ? t("portal.report.notReady")
          : code === "NOT_FOUND" || code === "BAD_REQUEST"
            ? t("portal.report.notFound")
            : t("portal.loadError");
    return (
      <div className="space-y-4">
        {back}
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            {message}
          </CardContent>
        </Card>
      </div>
    );
  }

  return <StudentReportView data={report.data} back={back} />;
}
