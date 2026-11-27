"use client";

import {
  ArrowRight,
  CheckCircle2,
  Clock,
  FileText,
  Languages,
  Lock,
  PlayCircle,
  RotateCcw,
  TrendingDown,
  TrendingUp,
  Trophy,
} from "lucide-react";
import Link from "next/link";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useAppLocale, type AppLocale } from "@/components/app-locale-provider";
import {
  durationMinutes,
  formatPortalDate,
  formatScore,
  interviewLanguageLabel,
} from "@/components/student/portal-format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { PortalAssignment, PortalOverview } from "@/lib/student-portal";
import { cn } from "@/lib/utils";

type Translate = (key: string, params?: Record<string, string | number>) => string;

export function PortalOverviewView({ data, email }: { data: PortalOverview; email: string }) {
  const { t, locale } = useAppLocale();
  const { stats } = data;

  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label={t("portal.stats.invited")} value={String(stats.invited)} icon={FileText} />
        <StatCard
          label={t("portal.stats.completed")}
          value={String(stats.completed)}
          icon={CheckCircle2}
        />
        <StatCard
          label={t("portal.stats.average")}
          value={formatScore(stats.averageScore) ?? t("portal.stats.noScore")}
          suffix={stats.averageScore != null ? "/10" : undefined}
          icon={TrendingUp}
          footer={<ScoreChange change={stats.lastChange} t={t} />}
        />
        <StatCard
          label={t("portal.stats.best")}
          value={formatScore(stats.bestScore) ?? t("portal.stats.noScore")}
          suffix={stats.bestScore != null ? "/10" : undefined}
          icon={Trophy}
        />
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">{t("portal.progress.title")}</CardTitle>
        </CardHeader>
        <CardContent>
          {data.progress.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {t("portal.progress.empty")}
            </p>
          ) : (
            <ProgressChart data={data} locale={locale} t={t} />
          )}
        </CardContent>
      </Card>

      <section className="space-y-3" aria-labelledby="portal-assignments">
        <h2 id="portal-assignments" className="font-heading text-lg font-semibold">
          {t("portal.assignments.title")}
        </h2>
        {data.assignments.length === 0 ? (
          <Card>
            <CardContent className="py-8 text-center text-sm text-muted-foreground">
              {t("portal.assignments.empty", { email })}
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {data.assignments.map((a) => (
              <AssignmentCard key={a.candidateId} assignment={a} locale={locale} t={t} />
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3" aria-labelledby="portal-attempts">
        <h2 id="portal-attempts" className="font-heading text-lg font-semibold">
          {t("portal.attempts.title")}
        </h2>
        <Card>
          <CardContent className="p-0">
            {data.attempts.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {t("portal.attempts.empty")}
              </p>
            ) : (
              <ul className="divide-y">
                {data.attempts.map((attempt) => {
                  const minutes = durationMinutes(attempt.durationSeconds);
                  const score = formatScore(attempt.score);
                  return (
                    <li
                      key={attempt.sessionId}
                      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{attempt.title}</p>
                        <p className="text-xs text-muted-foreground">
                          {formatPortalDate(attempt.completedAt ?? attempt.startedAt, locale)}
                          {minutes ? ` · ${t("portal.attempts.minutes", { minutes })}` : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <StatusBadge status={attempt.status} t={t} />
                        {score && (
                          <span className="text-sm font-semibold tabular-nums">
                            {score}
                            <span className="text-xs font-normal text-muted-foreground">/10</span>
                          </span>
                        )}
                        {attempt.reportAvailable && (
                          <Button asChild variant="ghost" size="sm">
                            <Link href={`/student/reports/${attempt.sessionId}`}>
                              {t("portal.action.report")}
                              <ArrowRight className="ml-1 h-3.5 w-3.5" />
                            </Link>
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>
    </>
  );
}

function StatCard({
  label,
  value,
  suffix,
  icon: Icon,
  footer,
}: {
  label: string;
  value: string;
  suffix?: string;
  icon: React.ComponentType<{ className?: string }>;
  footer?: React.ReactNode;
}) {
  return (
    <Card>
      <CardContent className="space-y-1 p-4">
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{label}</span>
          <Icon className="h-4 w-4" />
        </div>
        <p className="font-heading text-2xl font-semibold tabular-nums">
          {value}
          {suffix && <span className="ml-0.5 text-sm font-normal text-muted-foreground">{suffix}</span>}
        </p>
        {footer}
      </CardContent>
    </Card>
  );
}

function ScoreChange({ change, t }: { change: number | null; t: Translate }) {
  if (change == null || change === 0) return null;
  const up = change > 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <p
      className={cn(
        "flex items-center gap-1 text-xs",
        up ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400",
      )}
    >
      <Icon className="h-3.5 w-3.5" />
      {t("portal.stats.change", { change: `${up ? "+" : ""}${formatScore(change)}` })}
    </p>
  );
}

function ProgressChart({
  data,
  locale,
  t,
}: {
  data: PortalOverview;
  locale: AppLocale;
  t: Translate;
}) {
  const points = data.progress.map((p, index) => ({
    ...p,
    index: index + 1,
    label: formatPortalDate(p.completedAt, locale),
  }));
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: -16 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
            tickLine={false}
            axisLine={false}
            interval="preserveStartEnd"
          />
          <YAxis
            domain={[0, 10]}
            ticks={[0, 2, 4, 6, 8, 10]}
            tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
            tickLine={false}
            axisLine={false}
          />
          <Tooltip
            contentStyle={{
              background: "hsl(var(--popover))",
              border: "1px solid hsl(var(--border))",
              borderRadius: 8,
              fontSize: 12,
              color: "hsl(var(--popover-foreground))",
            }}
            labelFormatter={(_, payload) => payload?.[0]?.payload?.title ?? ""}
            formatter={(value) => [`${formatScore(Number(value))}/10`, t("portal.progress.score")]}
          />
          <Line
            type="monotone"
            dataKey="score"
            stroke="hsl(var(--primary))"
            strokeWidth={2}
            dot={{ r: 4, fill: "hsl(var(--primary))", strokeWidth: 0 }}
            activeDot={{ r: 6 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function StatusBadge({ status, t }: { status: PortalAssignment["status"]; t: Translate }) {
  const styles: Record<PortalAssignment["status"], string> = {
    NOT_STARTED: "bg-primary/10 text-primary",
    IN_PROGRESS: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
    COMPLETED: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
    ABANDONED: "bg-muted text-muted-foreground",
  };
  return (
    <Badge
      variant="outline"
      className={cn("shrink-0 whitespace-nowrap border-transparent font-medium", styles[status])}
    >
      {t(`portal.status.${status}`)}
    </Badge>
  );
}

function AssignmentCard({
  assignment: a,
  locale,
  t,
}: {
  assignment: PortalAssignment;
  locale: AppLocale;
  t: Translate;
}) {
  const score = formatScore(a.score);
  const closed = !a.startUrl && (a.status === "NOT_STARTED" || a.status === "IN_PROGRESS");

  return (
    <Card className="flex flex-col">
      <CardContent className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h3 className="font-medium leading-snug">{a.title}</h3>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>{t("portal.assignments.invited", { date: formatPortalDate(a.invitedAt, locale) })}</span>
              {a.timeLimitMinutes ? (
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  {t("portal.assignments.minutes", { minutes: a.timeLimitMinutes })}
                </span>
              ) : null}
              <span className="inline-flex items-center gap-1">
                <Languages className="h-3 w-3" />
                {interviewLanguageLabel(a.language)}
              </span>
            </div>
          </div>
          <StatusBadge status={a.status} t={t} />
        </div>

        {a.description && (
          <p className="line-clamp-2 text-sm text-muted-foreground">{a.description}</p>
        )}

        <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
          {a.startUrl && (
            <Button asChild size="sm">
              <Link href={a.startUrl}>
                <PlayCircle className="mr-1.5 h-4 w-4" />
                {a.status === "IN_PROGRESS" ? t("portal.action.resume") : t("portal.action.start")}
              </Link>
            </Button>
          )}
          {closed && (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Lock className="h-3.5 w-3.5" />
              {t("portal.assignments.closed")}
            </span>
          )}
          {a.status === "COMPLETED" && score && (
            <span className="mr-1 text-sm font-semibold tabular-nums">
              {score}
              <span className="text-xs font-normal text-muted-foreground">/10</span>
            </span>
          )}
          {a.reportAvailable && a.sessionId && (
            <Button asChild size="sm" variant="outline">
              <Link href={`/student/reports/${a.sessionId}`}>
                <FileText className="mr-1.5 h-4 w-4" />
                {t("portal.action.report")}
              </Link>
            </Button>
          )}
          {a.status === "COMPLETED" && !a.reportAvailable && (
            <span className="text-xs text-muted-foreground">
              {t("portal.assignments.reportHidden")}
            </span>
          )}
          {a.retakeUrl && (
            <Button asChild size="sm" variant="ghost">
              <Link href={a.retakeUrl}>
                <RotateCcw className="mr-1.5 h-4 w-4" />
                {t("portal.action.retake")}
              </Link>
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
