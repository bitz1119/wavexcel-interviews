/**
 * Batch / placement-readiness analytics for a Training & Placement Officer.
 * Pure functions over session rows so they can be unit-tested and reused for
 * CSV export; the tRPC router only loads and scopes the rows.
 */
import { parseCodeResults } from "@/lib/code-runner/report";
import { getSessionOverallScore, type SessionScoreInsights } from "@/lib/session-score";

/** Score bands on the 1–10 report scale. */
export const READY_MIN = 7.5;
export const ALMOST_MIN = 6;

export type Readiness = "ready" | "almost" | "needs_work";

export function readinessFor(score: number): Readiness {
  if (score >= READY_MIN) return "ready";
  if (score >= ALMOST_MIN) return "almost";
  return "needs_work";
}

/** Proctoring events that count as integrity flags (not neutral notices). */
const FLAG_TYPES = new Set([
  "page_departure",
  "paste",
  "multiple_faces",
  "no_face",
  "looking_away",
  "second_voice",
  "multi_screen",
]);

export interface BatchSessionRow {
  id: string;
  interviewId: string;
  interviewTitle: string;
  status: string;
  participantName: string | null;
  participantEmail: string | null;
  completedAt: string | null;
  startedAt: string;
  insights: unknown;
  antiCheatingLog: unknown;
  codeResults: unknown;
}

export interface BatchCandidateRow {
  email: string | null;
  major: string | null;
  graduationYear: number | null;
}

export interface StudentSummary {
  key: string;
  name: string;
  email: string | null;
  major: string | null;
  graduationYear: number | null;
  completedSessions: number;
  latestScore: number | null;
  firstScore: number | null;
  /** latest − first, when the student has 2+ scored sessions. */
  trend: number | null;
  readiness: Readiness | null;
  weakestTopic: string | null;
  codingPassRate: number | null;
  integrityFlags: number;
  readAloudFlag: boolean;
  lastActive: string;
  history: Array<{ at: string; score: number; interviewTitle: string }>;
}

export interface TopicSummary {
  name: string;
  avgScore: number;
  sessions: number;
  /** Share of sessions scoring below ALMOST_MIN on this topic. */
  lowShare: number;
}

export interface GroupSummary {
  name: string;
  students: number;
  avgScore: number | null;
  readyShare: number | null;
}

export interface BatchInsights {
  totals: {
    students: number;
    assessedStudents: number;
    completedSessions: number;
    inProgressSessions: number;
    avgScore: number | null;
    readyShare: number | null;
    needsAttention: number;
    integrityFlaggedStudents: number;
    codingPassRate: number | null;
  };
  readiness: Record<Readiness, number>;
  topics: TopicSummary[];
  byMajor: GroupSummary[];
  byInterview: Array<GroupSummary & { interviewId: string; completedSessions: number }>;
  students: StudentSummary[];
}

type Insights = SessionScoreInsights & {
  criteriaEvaluations?: Array<{ name?: string; score?: number | string | null }> | null;
  integrityAssessment?: { readAloudLikelihood?: string } | null;
};

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const round1 = (n: number | null) => (n == null ? null : Math.round(n * 10) / 10);

export function studentKey(row: Pick<BatchSessionRow, "participantEmail" | "participantName" | "id">): string {
  const email = row.participantEmail?.trim().toLowerCase();
  if (email) return `e:${email}`;
  const name = row.participantName?.trim().toLowerCase();
  return name ? `n:${name}` : `s:${row.id}`;
}

function integrityFlagCount(log: unknown): number {
  if (!Array.isArray(log)) return 0;
  return log.filter((v) => v && typeof v === "object" && FLAG_TYPES.has((v as { type?: string }).type ?? "")).length;
}

export function computeBatchInsights(
  sessions: BatchSessionRow[],
  candidates: BatchCandidateRow[] = [],
): BatchInsights {
  const profile = new Map<string, BatchCandidateRow>();
  for (const c of candidates) {
    const email = c.email?.trim().toLowerCase();
    if (email && !profile.has(email)) profile.set(email, c);
  }

  const topicScores = new Map<string, number[]>();
  const byStudent = new Map<string, BatchSessionRow[]>();
  for (const s of sessions) {
    const key = studentKey(s);
    const list = byStudent.get(key) ?? [];
    list.push(s);
    byStudent.set(key, list);
  }

  let codingPassed = 0;
  let codingTotal = 0;
  const students: StudentSummary[] = [];

  for (const [key, rows] of byStudent) {
    rows.sort((a, b) => (a.completedAt ?? a.startedAt).localeCompare(b.completedAt ?? b.startedAt));
    const scored: Array<{ row: BatchSessionRow; score: number; insights: Insights }> = [];
    let flags = 0;
    let readAloud = false;
    let sPassed = 0;
    let sTotal = 0;

    for (const row of rows) {
      const insights = (row.insights && typeof row.insights === "object" ? row.insights : null) as Insights | null;
      flags += integrityFlagCount(row.antiCheatingLog);
      const ra = insights?.integrityAssessment?.readAloudLikelihood;
      if (ra === "high" || ra === "medium") readAloud = true;
      for (const r of Object.values(parseCodeResults(row.codeResults))) {
        sPassed += r.passed;
        sTotal += r.total;
      }
      if (row.status !== "COMPLETED") continue;
      const score = getSessionOverallScore(insights);
      if (score == null) continue;
      scored.push({ row, score, insights: insights! });
      for (const c of insights?.criteriaEvaluations ?? []) {
        const n = num(c?.score);
        const name = c?.name?.trim();
        if (n == null || !name) continue;
        const list = topicScores.get(name) ?? [];
        list.push(n);
        topicScores.set(name, list);
      }
    }
    codingPassed += sPassed;
    codingTotal += sTotal;

    const latest = scored[scored.length - 1];
    const first = scored[0];
    let weakestTopic: string | null = null;
    if (latest) {
      let low = Infinity;
      for (const c of latest.insights.criteriaEvaluations ?? []) {
        const n = num(c?.score);
        if (n != null && c?.name && n < low) {
          low = n;
          weakestTopic = c.name;
        }
      }
    }
    const last = rows[rows.length - 1]!;
    const email = last.participantEmail?.trim() || null;
    const p = email ? profile.get(email.toLowerCase()) : undefined;
    students.push({
      key,
      name: last.participantName?.trim() || email || "Unnamed student",
      email,
      major: p?.major ?? null,
      graduationYear: p?.graduationYear ?? null,
      completedSessions: rows.filter((r) => r.status === "COMPLETED").length,
      latestScore: round1(latest?.score ?? null),
      firstScore: round1(first?.score ?? null),
      trend: scored.length >= 2 ? round1(latest!.score - first!.score) : null,
      readiness: latest ? readinessFor(latest.score) : null,
      weakestTopic,
      codingPassRate: sTotal > 0 ? sPassed / sTotal : null,
      integrityFlags: flags,
      readAloudFlag: readAloud,
      lastActive: last.completedAt ?? last.startedAt,
      history: scored.map((s) => ({
        at: s.row.completedAt ?? s.row.startedAt,
        score: round1(s.score)!,
        interviewTitle: s.row.interviewTitle,
      })),
    });
  }

  // Needs attention first, then lowest score; unassessed students last.
  const order: Record<Readiness, number> = { needs_work: 0, almost: 1, ready: 2 };
  students.sort((a, b) => {
    if (!a.readiness || !b.readiness) return a.readiness ? -1 : b.readiness ? 1 : a.name.localeCompare(b.name);
    return order[a.readiness] - order[b.readiness] || (a.latestScore ?? 0) - (b.latestScore ?? 0);
  });

  const assessed = students.filter((s) => s.latestScore != null);
  const readiness: Record<Readiness, number> = { ready: 0, almost: 0, needs_work: 0 };
  for (const s of assessed) readiness[s.readiness!]++;

  const topics: TopicSummary[] = [...topicScores.entries()]
    .filter(([, xs]) => xs.length >= 2)
    .map(([name, xs]) => ({
      name,
      avgScore: round1(avg(xs))!,
      sessions: xs.length,
      lowShare: xs.filter((x) => x < ALMOST_MIN).length / xs.length,
    }))
    .sort((a, b) => a.avgScore - b.avgScore);

  const group = (list: StudentSummary[]): Omit<GroupSummary, "name"> => {
    const scores = list.map((s) => s.latestScore).filter((x): x is number => x != null);
    return {
      students: list.length,
      avgScore: round1(avg(scores)),
      readyShare: scores.length ? scores.filter((x) => x >= READY_MIN).length / scores.length : null,
    };
  };

  const majors = new Map<string, StudentSummary[]>();
  for (const s of students) {
    const m = s.major ?? "Not specified";
    majors.set(m, [...(majors.get(m) ?? []), s]);
  }
  const byMajor = [...majors.entries()]
    .map(([name, list]) => ({ name, ...group(list) }))
    .sort((a, b) => (a.avgScore ?? 99) - (b.avgScore ?? 99));

  const interviews = new Map<string, { title: string; scores: number[]; students: Set<string>; completed: number }>();
  for (const s of sessions) {
    const e = interviews.get(s.interviewId) ?? { title: s.interviewTitle, scores: [], students: new Set(), completed: 0 };
    e.students.add(studentKey(s));
    if (s.status === "COMPLETED") {
      e.completed++;
      const sc = getSessionOverallScore(s.insights as SessionScoreInsights);
      if (sc != null) e.scores.push(sc);
    }
    interviews.set(s.interviewId, e);
  }
  const byInterview = [...interviews.entries()]
    .map(([interviewId, e]) => ({
      interviewId,
      name: e.title,
      students: e.students.size,
      completedSessions: e.completed,
      avgScore: round1(avg(e.scores)),
      readyShare: e.scores.length ? e.scores.filter((x) => x >= READY_MIN).length / e.scores.length : null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const latestScores = assessed.map((s) => s.latestScore!);
  return {
    totals: {
      students: students.length,
      assessedStudents: assessed.length,
      completedSessions: sessions.filter((s) => s.status === "COMPLETED").length,
      inProgressSessions: sessions.filter((s) => s.status === "IN_PROGRESS").length,
      avgScore: round1(avg(latestScores)),
      readyShare: assessed.length ? readiness.ready / assessed.length : null,
      needsAttention: readiness.needs_work,
      integrityFlaggedStudents: students.filter((s) => s.integrityFlags >= 3 || s.readAloudFlag).length,
      codingPassRate: codingTotal > 0 ? codingPassed / codingTotal : null,
    },
    readiness,
    topics,
    byMajor,
    byInterview,
    students,
  };
}

const READINESS_LABEL: Record<Readiness, string> = {
  ready: "Placement-ready",
  almost: "Almost ready",
  needs_work: "Needs work",
};

export function readinessLabel(r: Readiness | null): string {
  return r ? READINESS_LABEL[r] : "Not assessed";
}

/** CSV for the placement cell (opens in Excel / Google Sheets). */
export function studentsToCsv(students: StudentSummary[]): string {
  const cell = (v: unknown) => {
    const s = v == null ? "" : String(v);
    // Neutralise spreadsheet formulas from student-entered names.
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const header = [
    "Name",
    "Email",
    "Department/Major",
    "Graduation year",
    "Readiness",
    "Latest score (/10)",
    "First score (/10)",
    "Change",
    "Completed interviews",
    "Weakest area",
    "Coding tests passed (%)",
    "Integrity flags",
    "Read-aloud suspected",
    "Last active",
  ];
  const rows = students.map((s) => [
    s.name,
    s.email,
    s.major,
    s.graduationYear,
    readinessLabel(s.readiness),
    s.latestScore,
    s.firstScore,
    s.trend,
    s.completedSessions,
    s.weakestTopic,
    s.codingPassRate == null ? "" : Math.round(s.codingPassRate * 100),
    s.integrityFlags,
    s.readAloudFlag ? "Yes" : "No",
    s.lastActive.slice(0, 10),
  ]);
  return [header, ...rows].map((r) => r.map(cell).join(",")).join("\n");
}
