"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Code2,
  Download,
  GraduationCap,
  Minus,
  Printer,
  Search,
  ShieldAlert,
  Target,
  Users,
} from "lucide-react";

import { useProject } from "@/components/project-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ALMOST_MIN,
  READY_MIN,
  studentsToCsv,
  type Readiness,
  type StudentSummary,
} from "@/lib/insights/batch";
import { trpc } from "@/lib/trpc/client";
import { cn } from "@/lib/utils";

/* Status colours are reserved for readiness and always paired with an icon + label. */
const STATUS: Record<Readiness, { label: string; bar: string; text: string; chip: string; Icon: typeof CheckCircle2 }> = {
  ready: {
    label: "Placement-ready",
    bar: "bg-emerald-500",
    text: "text-emerald-700 dark:text-emerald-300",
    chip: "border-emerald-500/30 bg-emerald-500/10",
    Icon: CheckCircle2,
  },
  almost: {
    label: "Almost ready",
    bar: "bg-amber-400",
    text: "text-amber-700 dark:text-amber-300",
    chip: "border-amber-500/30 bg-amber-500/10",
    Icon: Target,
  },
  needs_work: {
    label: "Needs work",
    bar: "bg-red-500",
    text: "text-red-700 dark:text-red-300",
    chip: "border-red-500/30 bg-red-500/10",
    Icon: AlertTriangle,
  },
};
const ORDER: Readiness[] = ["ready", "almost", "needs_work"];

const pct = (x: number | null | undefined) => (x == null ? "—" : `${Math.round(x * 100)}%`);
const score = (x: number | null | undefined) => (x == null ? "—" : x.toFixed(1));

const RANGES = [
  { value: "all", label: "All time" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "365", label: "Last 12 months" },
];

type SortKey = "readiness" | "name" | "latestScore" | "trend" | "completedSessions" | "codingPassRate" | "integrityFlags";

function Stat({
  label,
  value,
  hint,
  icon: Icon,
  loading,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  icon: typeof Users;
  loading: boolean;
  tone?: "warn";
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          {label}
          <Icon className={cn("h-4 w-4", tone === "warn" && "text-amber-500")} />
        </div>
        {loading ? (
          <Skeleton className="mt-2 h-7 w-16" />
        ) : (
          <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
        )}
        {hint && <div className="mt-0.5 text-[11px] text-muted-foreground">{hint}</div>}
      </CardContent>
    </Card>
  );
}

function ReadinessChip({ r }: { r: Readiness | null }) {
  if (!r) return <span className="text-xs text-muted-foreground">Not assessed</span>;
  const s = STATUS[r];
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium", s.chip, s.text)}>
      <s.Icon className="h-3 w-3" />
      {s.label}
    </span>
  );
}

function Trend({ value }: { value: number | null }) {
  if (value == null) return <span className="text-muted-foreground">—</span>;
  if (Math.abs(value) < 0.05)
    return (
      <span className="inline-flex items-center gap-0.5 text-muted-foreground">
        <Minus className="h-3 w-3" />0
      </span>
    );
  const up = value > 0;
  return (
    <span className={cn("inline-flex items-center gap-0.5 tabular-nums", up ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400")}>
      {up ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
      {up ? "+" : ""}
      {value.toFixed(1)}
    </span>
  );
}

/** Tiny score history for one student (1–10 scale). */
function Sparkline({ history }: { history: StudentSummary["history"] }) {
  if (history.length < 2) return null;
  const w = 64;
  const h = 18;
  const pts = history.map((p, i) => [(i / (history.length - 1)) * (w - 4) + 2, h - 2 - ((p.score - 1) / 9) * (h - 4)] as const);
  return (
    <svg width={w} height={h} className="text-primary" aria-hidden>
      <polyline points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" />
      <circle cx={pts[pts.length - 1]![0]} cy={pts[pts.length - 1]![1]} r={2.5} fill="currentColor" />
    </svg>
  );
}

function SortHead({
  k,
  sort,
  onSort,
  children,
  className,
}: {
  k: SortKey;
  sort: { key: SortKey; dir: 1 | -1 };
  onSort: (k: SortKey) => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <th
      className={cn("px-3 py-2 font-medium", className)}
      aria-sort={sort.key === k ? (sort.dir === 1 ? "ascending" : "descending") : undefined}
    >
      <button type="button" onClick={() => onSort(k)} className="inline-flex items-center gap-1 hover:text-foreground">
        {children}
        {sort.key === k && <span aria-hidden>{sort.dir === 1 ? "▲" : "▼"}</span>}
      </button>
    </th>
  );
}

export default function ReadinessPage() {
  const { currentProject } = useProject();
  const [interviewId, setInterviewId] = useState("all");
  const [range, setRange] = useState("all");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Readiness | "all" | "flagged">("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "readiness", dir: 1 });

  const { data, isLoading } = trpc.insights.batch.useQuery(
    {
      projectId: currentProject?.id,
      interviewIds: interviewId === "all" ? undefined : [interviewId],
      sinceDays: range === "all" ? undefined : Number(range),
    },
    { keepPreviousData: true },
  );

  const students = useMemo(() => {
    const list = data?.students ?? [];
    const q = search.trim().toLowerCase();
    const rank: Record<Readiness, number> = { needs_work: 0, almost: 1, ready: 2 };
    const filtered = list.filter((s) => {
      if (filter === "flagged" && !(s.integrityFlags >= 3 || s.readAloudFlag)) return false;
      if (filter !== "all" && filter !== "flagged" && s.readiness !== filter) return false;
      if (!q) return true;
      return [s.name, s.email, s.major, s.weakestTopic].some((v) => v?.toLowerCase().includes(q));
    });
    const val = (s: StudentSummary): number | string => {
      switch (sort.key) {
        case "name":
          return s.name.toLowerCase();
        case "readiness":
          return s.readiness ? rank[s.readiness] * 100 + (s.latestScore ?? 0) : 999;
        default:
          return (s[sort.key] as number | null) ?? -Infinity;
      }
    };
    return [...filtered].sort((a, b) => {
      const x = val(a);
      const y = val(b);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    });
  }, [data?.students, search, filter, sort]);

  const toggleSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === "name" || key === "readiness" ? 1 : -1 }));

  const downloadCsv = () => {
    const csv = studentsToCsv(students);
    const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `placement-readiness-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const t = data?.totals;
  const assessed = t?.assessedStudents ?? 0;
  const maxTopic = 10;


  return (
    <div className="space-y-6" data-testid="readiness-page">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="wx-eyebrow">Placement cell</div>
          <h1 className="mt-2 text-3xl font-bold">
            Batch <span className="wx-soft">readiness</span>
          </h1>
          <p className="text-muted-foreground">
            How ready each student is for campus drives, the topics the batch is weakest in, and who needs help.
          </p>
        </div>
        <div className="no-print flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => window.print()}>
            <Printer className="mr-1.5 h-4 w-4" />
            Print report
          </Button>
          <Button size="sm" onClick={downloadCsv} disabled={students.length === 0}>
            <Download className="mr-1.5 h-4 w-4" />
            Download CSV
          </Button>
        </div>
      </div>

      {/* Filters — one row above everything they control */}
      <div className="no-print flex flex-wrap gap-2">
        <Select value={interviewId} onValueChange={setInterviewId}>
          <SelectTrigger className="w-full sm:w-[280px]" aria-label="Interview">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All interviews</SelectItem>
            {(data?.interviews ?? []).map((i) => (
              <SelectItem key={i.id} value={i.id}>
                {i.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={range} onValueChange={setRange}>
          <SelectTrigger className="w-full sm:w-[160px]" aria-label="Time range">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {RANGES.map((r) => (
              <SelectItem key={r.value} value={r.value}>
                {r.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {currentProject && (
          <span className="self-center text-xs text-muted-foreground">Batch: {currentProject.name}</span>
        )}
      </div>

      {/* Headline numbers */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="Students assessed" value={t ? `${assessed}` : "—"} hint={t ? `${t.completedSessions} interviews completed` : undefined} icon={Users} loading={isLoading} />
        <Stat label="Placement-ready" value={pct(t?.readyShare)} hint={`Latest score ≥ ${READY_MIN}/10`} icon={GraduationCap} loading={isLoading} />
        <Stat label="Average score" value={t?.avgScore != null ? `${t.avgScore}/10` : "—"} hint="Each student's latest interview" icon={Target} loading={isLoading} />
        <Stat label="Need attention" value={t ? `${t.needsAttention}` : "—"} hint={`Latest score below ${ALMOST_MIN}/10`} icon={AlertTriangle} loading={isLoading} tone={t?.needsAttention ? "warn" : undefined} />
        <Stat label="Coding tests passed" value={pct(t?.codingPassRate)} hint={t?.integrityFlaggedStudents ? `${t.integrityFlaggedStudents} students with integrity flags` : "Auto-graded submissions"} icon={Code2} loading={isLoading} />
      </div>

      {!isLoading && assessed === 0 && (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            No completed interviews yet for this selection. Create a mock interview from the Subject Library and share it with
            students — results appear here as they finish.
          </CardContent>
        </Card>
      )}

      {assessed > 0 && data && (
        <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
          {/* Readiness split */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Readiness of {assessed} student{assessed === 1 ? "" : "s"}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex h-4 w-full gap-[2px] overflow-hidden rounded" role="img" aria-label="Readiness split">
                {ORDER.filter((r) => data.readiness[r] > 0).map((r) => (
                  <div
                    key={r}
                    className={cn("h-full first:rounded-l last:rounded-r", STATUS[r].bar)}
                    style={{ width: `${(data.readiness[r] / assessed) * 100}%` }}
                    title={`${STATUS[r].label}: ${data.readiness[r]} student${data.readiness[r] === 1 ? "" : "s"} (${pct(data.readiness[r] / assessed)})`}
                  />
                ))}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {ORDER.map((r) => {
                  const S = STATUS[r];
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setFilter((f) => (f === r ? "all" : r))}
                      className={cn(
                        "rounded-lg border p-2 text-left transition-colors hover:bg-muted/50",
                        filter === r && "ring-1 ring-primary",
                      )}
                    >
                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span className={cn("h-2 w-2 rounded-full", S.bar)} />
                        <S.Icon className={cn("h-3 w-3", S.text)} />
                        {S.label}
                      </div>
                      <div className="mt-1 text-lg font-semibold tabular-nums">
                        {data.readiness[r]}
                        <span className="ml-1 text-xs font-normal text-muted-foreground">{pct(data.readiness[r] / assessed)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Bands use each student&apos;s latest AI score: ready ≥ {READY_MIN}, almost {ALMOST_MIN}–{READY_MIN}, needs work &lt; {ALMOST_MIN}.
                Click a band to filter the student list.
              </p>
            </CardContent>
          </Card>

          {/* Weakest topics */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Weakest areas across the batch</CardTitle>
            </CardHeader>
            <CardContent>
              {data.topics.length === 0 ? (
                <p className="text-sm text-muted-foreground">Not enough scored interviews yet.</p>
              ) : (
                <ul className="space-y-2.5" data-testid="readiness-topics">
                  {data.topics.slice(0, 8).map((topic) => (
                    <li key={topic.name} title={`${topic.name}: average ${topic.avgScore}/10 over ${topic.sessions} interviews; ${pct(topic.lowShare)} scored below ${ALMOST_MIN}`}>
                      <div className="flex items-baseline justify-between gap-2 text-sm">
                        <span className="truncate">{topic.name}</span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          <span className="font-medium text-foreground">{topic.avgScore}</span>/10
                          {topic.lowShare > 0 && <span className="ml-2 text-xs">{pct(topic.lowShare)} below {ALMOST_MIN}</span>}
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full rounded-full bg-muted">
                        <div className="h-full rounded-full bg-primary" style={{ width: `${(topic.avgScore / maxTopic) * 100}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {assessed > 0 && data && (data.byMajor.length > 1 || data.byInterview.length > 1) && (
        <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
          {data.byMajor.length > 1 && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">By department</CardTitle>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="py-1 font-medium">Department</th>
                      <th className="py-1 text-right font-medium">Students</th>
                      <th className="py-1 text-right font-medium">Avg score</th>
                      <th className="py-1 text-right font-medium">Ready</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byMajor.map((m) => (
                      <tr key={m.name} className="border-t">
                        <td className="py-1.5">{m.name}</td>
                        <td className="py-1.5 text-right tabular-nums">{m.students}</td>
                        <td className="py-1.5 text-right tabular-nums">{score(m.avgScore)}</td>
                        <td className="py-1.5 text-right tabular-nums">{pct(m.readyShare)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          )}
          {data.byInterview.length > 1 && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">By interview</CardTitle>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="py-1 font-medium">Interview</th>
                      <th className="py-1 text-right font-medium">Completed</th>
                      <th className="py-1 text-right font-medium">Avg score</th>
                      <th className="py-1 text-right font-medium">Ready</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byInterview.map((i) => (
                      <tr key={i.interviewId} className="border-t">
                        <td className="max-w-[220px] truncate py-1.5" title={i.name}>
                          {i.name}
                        </td>
                        <td className="py-1.5 text-right tabular-nums">{i.completedSessions}</td>
                        <td className="py-1.5 text-right tabular-nums">{score(i.avgScore)}</td>
                        <td className="py-1.5 text-right tabular-nums">{pct(i.readyShare)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* Students */}
      {(data?.students.length ?? 0) > 0 && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-3">
            <CardTitle className="text-base">Students ({students.length})</CardTitle>
            <div className="no-print flex flex-wrap items-center gap-2">
              <div className="flex gap-1 text-xs">
                {(
                  [
                    ["all", "All"],
                    ["needs_work", "Needs work"],
                    ["almost", "Almost"],
                    ["ready", "Ready"],
                    ["flagged", "Integrity flags"],
                  ] as const
                ).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setFilter(v)}
                    className={cn(
                      "rounded-full border px-2.5 py-1 transition-colors",
                      filter === v ? "border-primary bg-primary/10 text-foreground" : "text-muted-foreground hover:bg-muted/50",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="relative w-full sm:w-auto">
                <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name, email, department…"
                  className="h-9 w-full pl-8 text-xs sm:w-[230px]"
                />
              </div>
            </div>
          </CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full min-w-[860px] text-sm" data-testid="readiness-students">
              <thead className="border-y bg-muted/30 text-left text-xs text-muted-foreground">
                <tr>
                  <SortHead sort={sort} onSort={toggleSort} k="name">Student</SortHead>
                  <SortHead sort={sort} onSort={toggleSort} k="readiness">Readiness</SortHead>
                  <SortHead sort={sort} onSort={toggleSort} k="latestScore" className="text-right">Latest</SortHead>
                  <SortHead sort={sort} onSort={toggleSort} k="trend">Progress</SortHead>
                  <th className="px-3 py-2 font-medium">Weakest area</th>
                  <SortHead sort={sort} onSort={toggleSort} k="codingPassRate" className="text-right">Coding</SortHead>
                  <SortHead sort={sort} onSort={toggleSort} k="integrityFlags" className="text-right">Integrity</SortHead>
                  <SortHead sort={sort} onSort={toggleSort} k="completedSessions" className="text-right">Interviews</SortHead>
                </tr>
              </thead>
              <tbody>
                {students.map((s) => (
                  <tr key={s.key} className="border-b last:border-0 hover:bg-muted/30">
                    <td className="px-3 py-2">
                      <div className="font-medium">{s.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {[s.major, s.email].filter(Boolean).join(" · ") || "—"}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <ReadinessChip r={s.readiness} />
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{score(s.latestScore)}</td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2" title={s.history.map((h) => `${h.at.slice(0, 10)} · ${h.interviewTitle}: ${h.score}`).join("\n")}>
                        <Sparkline history={s.history} />
                        <Trend value={s.trend} />
                      </div>
                    </td>
                    <td className="max-w-[180px] truncate px-3 py-2 text-muted-foreground" title={s.weakestTopic ?? undefined}>
                      {s.weakestTopic ?? "—"}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{pct(s.codingPassRate)}</td>
                    <td className="px-3 py-2 text-right">
                      {s.integrityFlags >= 3 || s.readAloudFlag ? (
                        <span
                          className="inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300"
                          title={`${s.integrityFlags} proctoring alerts${s.readAloudFlag ? "; answers may have been read aloud" : ""}`}
                        >
                          <ShieldAlert className="h-3.5 w-3.5" />
                          {s.integrityFlags}
                          {s.readAloudFlag ? " + read-aloud" : ""}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground tabular-nums">{s.integrityFlags}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{s.completedSessions}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {students.length === 0 && (
              <p className="px-4 py-6 text-center text-sm text-muted-foreground">No students match these filters.</p>
            )}
          </CardContent>
        </Card>
      )}

      {data?.truncated && (
        <p className="text-xs text-muted-foreground">
          Showing the most recent 10,000 interviews. Narrow the interview or time range to see older ones.
        </p>
      )}
      <p className="text-[11px] text-muted-foreground">
        Scores come from AI evaluations of each interview and are a guide for mentoring, not a placement decision on their own.
        Students who started but haven&apos;t finished an interview show as Not assessed.
      </p>
    </div>
  );
}
