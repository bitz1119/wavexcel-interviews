import { getSessionOverallScore, type SessionScoreInsights } from "@/lib/session-score";

/**
 * Pure helpers behind the student portal. The router loads rows with the
 * service-role client; everything that decides what a student may see lives
 * here so it can be unit tested without a database.
 */

export type PortalSessionStatus = "IN_PROGRESS" | "COMPLETED" | "ABANDONED";

export interface PortalInterviewRow {
  id: string;
  title: string;
  description: string | null;
  language: string;
  isActive: boolean;
  studentReportVisible: boolean;
  timeLimitMinutes: number | null;
  publicSlug: string | null;
  requireInvite: boolean;
}

export interface PortalCandidateRow {
  id: string;
  interviewId: string;
  inviteToken: string | null;
  sessionId: string | null;
  createdAt: string;
}

export interface PortalSessionRow {
  id: string;
  interviewId: string;
  status: PortalSessionStatus;
  startedAt: string;
  completedAt: string | null;
  totalDurationSeconds: number | null;
  insights: unknown;
}

export type AssignmentStatus = "NOT_STARTED" | PortalSessionStatus;

export interface PortalAssignment {
  candidateId: string;
  interviewId: string;
  title: string;
  description: string | null;
  language: string;
  timeLimitMinutes: number | null;
  status: AssignmentStatus;
  invitedAt: string;
  /** Where "Start" / "Resume" goes; null when the interview cannot be taken now. */
  startUrl: string | null;
  sessionId: string | null;
  score: number | null;
  reportAvailable: boolean;
  /** Public mock interviews can be taken again from their shareable link. */
  retakeUrl: string | null;
}

export interface PortalAttempt {
  sessionId: string;
  interviewId: string;
  title: string;
  status: PortalSessionStatus;
  startedAt: string;
  completedAt: string | null;
  durationSeconds: number | null;
  score: number | null;
  reportAvailable: boolean;
}

export interface PortalProgressPoint {
  sessionId: string;
  title: string;
  completedAt: string;
  score: number;
}

export interface PortalOverview {
  assignments: PortalAssignment[];
  attempts: PortalAttempt[];
  progress: PortalProgressPoint[];
  stats: {
    invited: number;
    completed: number;
    pending: number;
    averageScore: number | null;
    bestScore: number | null;
    /** Latest score minus the one before it; null with fewer than two. */
    lastChange: number | null;
  };
}

/** Lower-cases and trims an email for comparisons. */
export function normalizeEmail(email: string | null | undefined): string | null {
  const value = email?.trim().toLowerCase();
  return value ? value : null;
}

/**
 * Escapes LIKE wildcards so an email like `first_last@x.in` matches only
 * itself in an `ilike` filter (`_` would otherwise match any character).
 */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/** The portal is open only once the student proved they own their current email. */
export function isPortalVerified(
  currentEmail: string | null | undefined,
  verifiedEmail: string | null | undefined,
): boolean {
  const current = normalizeEmail(currentEmail);
  const verified = normalizeEmail(verifiedEmail);
  return !!current && current === verified;
}

function roundScore(score: number | null): number | null {
  return score === null ? null : Math.round(score * 10) / 10;
}

function scoreFor(
  session: PortalSessionRow | undefined,
  interview: PortalInterviewRow | undefined,
): number | null {
  if (!session || !interview?.studentReportVisible) return null;
  if (session.status !== "COMPLETED") return null;
  return roundScore(getSessionOverallScore(session.insights as SessionScoreInsights));
}

function hasReport(
  session: PortalSessionRow | undefined,
  interview: PortalInterviewRow | undefined,
): boolean {
  return (
    !!session &&
    !!interview?.studentReportVisible &&
    session.status === "COMPLETED" &&
    session.insights != null
  );
}

function publicRetakeUrl(interview: PortalInterviewRow | undefined): string | null {
  if (!interview?.isActive || interview.requireInvite || !interview.publicSlug) {
    return null;
  }
  return `/i/${encodeURIComponent(interview.publicSlug)}`;
}

export function buildPortalOverview(input: {
  candidates: PortalCandidateRow[];
  sessions: PortalSessionRow[];
  interviews: PortalInterviewRow[];
}): PortalOverview {
  const interviewById = new Map(input.interviews.map((i) => [i.id, i]));
  const sessionById = new Map(input.sessions.map((s) => [s.id, s]));

  const assignments: PortalAssignment[] = input.candidates
    .filter((c) => interviewById.has(c.interviewId))
    .map((c) => {
      const interview = interviewById.get(c.interviewId)!;
      const session = c.sessionId ? sessionById.get(c.sessionId) : undefined;
      const status: AssignmentStatus = session?.status ?? "NOT_STARTED";
      const canTake =
        interview.isActive &&
        !!c.inviteToken &&
        (status === "NOT_STARTED" || status === "IN_PROGRESS");
      return {
        candidateId: c.id,
        interviewId: interview.id,
        title: interview.title,
        description: interview.description,
        language: interview.language,
        timeLimitMinutes: interview.timeLimitMinutes,
        status,
        invitedAt: c.createdAt,
        startUrl: canTake ? `/i/invite/${encodeURIComponent(c.inviteToken!)}` : null,
        sessionId: session?.id ?? null,
        score: scoreFor(session, interview),
        reportAvailable: hasReport(session, interview),
        retakeUrl: status === "COMPLETED" ? publicRetakeUrl(interview) : null,
      };
    })
    .sort((a, b) => {
      // Things to do first, then most recent invites.
      const rank = (s: AssignmentStatus) =>
        s === "IN_PROGRESS" ? 0 : s === "NOT_STARTED" ? 1 : 2;
      return rank(a.status) - rank(b.status) || b.invitedAt.localeCompare(a.invitedAt);
    });

  const attempts: PortalAttempt[] = input.sessions
    .filter((s) => interviewById.has(s.interviewId))
    .map((s) => {
      const interview = interviewById.get(s.interviewId)!;
      return {
        sessionId: s.id,
        interviewId: s.interviewId,
        title: interview.title,
        status: s.status,
        startedAt: s.startedAt,
        completedAt: s.completedAt,
        durationSeconds: s.totalDurationSeconds,
        score: scoreFor(s, interview),
        reportAvailable: hasReport(s, interview),
      };
    })
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));

  const progress: PortalProgressPoint[] = attempts
    .filter((a): a is PortalAttempt & { score: number; completedAt: string } =>
      a.score !== null && a.completedAt !== null,
    )
    .map((a) => ({
      sessionId: a.sessionId,
      title: a.title,
      completedAt: a.completedAt,
      score: a.score,
    }))
    .sort((a, b) => a.completedAt.localeCompare(b.completedAt));

  const scores = progress.map((p) => p.score);
  const averageScore = scores.length
    ? roundScore(scores.reduce((sum, s) => sum + s, 0) / scores.length)
    : null;
  const bestScore = scores.length ? Math.max(...scores) : null;
  const lastChange =
    scores.length >= 2
      ? roundScore(scores[scores.length - 1] - scores[scores.length - 2])
      : null;

  return {
    assignments,
    attempts,
    progress,
    stats: {
      invited: assignments.length,
      completed: attempts.filter((a) => a.status === "COMPLETED").length,
      pending: assignments.filter(
        (a) => a.status === "NOT_STARTED" || a.status === "IN_PROGRESS",
      ).length,
      averageScore,
      bestScore,
      lastChange,
    },
  };
}
