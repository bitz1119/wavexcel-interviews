"use client";

import { ChevronDown, ChevronUp, ThumbsUp, Wrench } from "lucide-react";
import { useState } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import { useAppLocale } from "@/components/app-locale-provider";
import {
  durationMinutes,
  formatPortalDate,
  formatScore,
  interviewLanguageLabel,
} from "@/components/student/portal-format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { AppRouter } from "@/server/routers/_app";

export type StudentReport = inferRouterOutputs<AppRouter>["student"]["report"];

function scoreTone(score: number | null): string {
  if (score == null) return "text-muted-foreground";
  if (score >= 7.5) return "text-emerald-600 dark:text-emerald-400";
  if (score >= 5) return "text-amber-600 dark:text-amber-400";
  return "text-rose-600 dark:text-rose-400";
}

function toNumber(value: number | string | undefined): number | null {
  if (value == null) return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export function StudentReportView({
  data,
  back,
}: {
  data: StudentReport;
  back?: React.ReactNode;
}) {
  const { t, locale } = useAppLocale();
  const [showTranscript, setShowTranscript] = useState(false);
  const overall = data.overallScore;
  const minutes = durationMinutes(data.durationSeconds);

  return (
    <div className="space-y-6">
      {back}

      <Card>
        <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <h1 className="font-heading text-xl font-semibold sm:text-2xl">{data.interview.title}</h1>
            <p className="text-xs text-muted-foreground">
              {t("portal.report.completedOn", {
                date: formatPortalDate(data.completedAt ?? data.startedAt, locale),
              })}
              {minutes ? ` · ${t("portal.attempts.minutes", { minutes })}` : ""}
              {` · ${interviewLanguageLabel(data.interview.language)}`}
            </p>
          </div>
          {overall != null && (
            <div className="shrink-0 text-left sm:text-right">
              <p className="text-xs text-muted-foreground">{t("portal.report.overall")}</p>
              <p className={cn("font-heading text-4xl font-semibold tabular-nums", scoreTone(overall))}>
                {formatScore(overall)}
                <span className="text-base font-normal text-muted-foreground">/10</span>
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {data.summary && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{t("portal.report.summary")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="whitespace-pre-line text-sm leading-relaxed">{data.summary}</p>
          </CardContent>
        </Card>
      )}

      {data.criteriaEvaluations.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{t("portal.report.criteria")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {data.criteriaEvaluations.map((c, i) => {
              const score = toNumber(c.score);
              return (
                <div key={`${c.name}-${i}`} className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="font-medium">{c.name}</span>
                    {score != null && (
                      <span className={cn("font-semibold tabular-nums", scoreTone(score))}>
                        {formatScore(score)}/10
                      </span>
                    )}
                  </div>
                  {score != null && (
                    <div
                      className="h-1.5 overflow-hidden rounded-full bg-muted"
                      role="meter"
                      aria-valuemin={0}
                      aria-valuemax={10}
                      aria-valuenow={score}
                      aria-label={c.name}
                    >
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${Math.min(100, Math.max(0, score * 10))}%` }}
                      />
                    </div>
                  )}
                  {c.reasoning && <p className="text-xs text-muted-foreground">{c.reasoning}</p>}
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {data.questionEvaluations.length > 0 && (
        <section className="space-y-3" aria-labelledby="report-questions">
          <h2 id="report-questions" className="font-heading text-lg font-semibold">
            {t("portal.report.byQuestion")}
          </h2>
          {data.questionEvaluations.map((q, i) => {
            const score = toNumber(q.score);
            return (
              <Card key={i}>
                <CardContent className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs text-muted-foreground">
                        {t("portal.report.question", { n: i + 1 })}
                      </p>
                      <p className="font-medium leading-snug">{q.question}</p>
                    </div>
                    {score != null && (
                      <span className={cn("shrink-0 text-lg font-semibold tabular-nums", scoreTone(score))}>
                        {formatScore(score)}
                        <span className="text-xs font-normal text-muted-foreground">/10</span>
                      </span>
                    )}
                  </div>
                  {q.evaluation && <p className="text-sm leading-relaxed">{q.evaluation}</p>}
                  <div className="grid gap-3 sm:grid-cols-2">
                    {q.highlights && q.highlights.length > 0 && (
                      <FeedbackList
                        title={t("portal.report.strengths")}
                        items={q.highlights}
                        icon={ThumbsUp}
                        tone="text-emerald-600 dark:text-emerald-400"
                      />
                    )}
                    {q.improvements && q.improvements.length > 0 && (
                      <FeedbackList
                        title={t("portal.report.improvements")}
                        items={q.improvements}
                        icon={Wrench}
                        tone="text-amber-600 dark:text-amber-400"
                      />
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </section>
      )}

      {data.transcript.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <button
              type="button"
              className="flex w-full items-center justify-between text-left"
              onClick={() => setShowTranscript((v) => !v)}
              aria-expanded={showTranscript}
            >
              <CardTitle className="text-base">{t("portal.report.transcript")}</CardTitle>
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                {showTranscript ? t("portal.report.hideTranscript") : t("portal.report.showTranscript")}
                {showTranscript ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </span>
            </button>
          </CardHeader>
          {showTranscript && (
            <CardContent className="space-y-3">
              {data.transcript.map((m) => {
                const isUser = m.role === "USER";
                return (
                  <div key={m.id} className={cn("flex", isUser ? "justify-end" : "justify-start")}>
                    <div
                      className={cn(
                        "max-w-[85%] rounded-2xl px-3 py-2 text-sm",
                        isUser ? "bg-primary text-primary-foreground" : "bg-muted",
                      )}
                    >
                      <p className="mb-0.5 text-[11px] opacity-70">
                        {isUser ? t("portal.report.you") : t("portal.report.interviewer")}
                      </p>
                      <p className="whitespace-pre-line">{m.content}</p>
                    </div>
                  </div>
                );
              })}
            </CardContent>
          )}
        </Card>
      )}
    </div>
  );
}

function FeedbackList({
  title,
  items,
  icon: Icon,
  tone,
}: {
  title: string;
  items: string[];
  icon: React.ComponentType<{ className?: string }>;
  tone: string;
}) {
  return (
    <div className="rounded-lg border p-3">
      <p className={cn("mb-1.5 flex items-center gap-1.5 text-xs font-medium", tone)}>
        <Icon className="h-3.5 w-3.5" />
        {title}
      </p>
      <ul className="list-disc space-y-1 pl-4 text-sm text-muted-foreground">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </div>
  );
}
