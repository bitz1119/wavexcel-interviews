import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  buildPortalOverview,
  escapeLikePattern,
  isPortalVerified,
  normalizeEmail,
  type PortalCandidateRow,
  type PortalInterviewRow,
  type PortalSessionRow,
} from "../src/lib/student-portal";

function interview(overrides: Partial<PortalInterviewRow> = {}): PortalInterviewRow {
  return {
    id: "int-1",
    title: "DBMS mock",
    description: null,
    language: "en",
    isActive: true,
    studentReportVisible: true,
    timeLimitMinutes: 20,
    publicSlug: null,
    requireInvite: true,
    ...overrides,
  };
}

function candidate(overrides: Partial<PortalCandidateRow> = {}): PortalCandidateRow {
  return {
    id: "cand-1",
    interviewId: "int-1",
    inviteToken: "tok-1",
    sessionId: null,
    createdAt: "2026-11-01T10:00:00Z",
    ...overrides,
  };
}

function session(overrides: Partial<PortalSessionRow> = {}): PortalSessionRow {
  return {
    id: "sess-1",
    interviewId: "int-1",
    status: "COMPLETED",
    startedAt: "2026-11-02T10:00:00Z",
    completedAt: "2026-11-02T10:20:00Z",
    totalDurationSeconds: 1200,
    insights: { questionEvaluations: [{ score: 6 }, { score: 8 }] },
    ...overrides,
  };
}

test("email helpers normalise case and escape LIKE wildcards", () => {
  assert.equal(normalizeEmail("  Riya.Sharma@College.EDU "), "riya.sharma@college.edu");
  assert.equal(normalizeEmail(""), null);
  assert.equal(escapeLikePattern("first_last%x@c.in"), "first\\_last\\%x@c.in");
  assert.equal(escapeLikePattern("a\\b@c.in"), "a\\\\b@c.in");
});

test("portal is verified only for the email the student proved", () => {
  assert.equal(isPortalVerified("Riya@college.edu", "riya@college.edu"), true);
  assert.equal(isPortalVerified("riya@college.edu", null), false);
  // Changing the account email locks the portal until re-verified.
  assert.equal(isPortalVerified("new@college.edu", "riya@college.edu"), false);
  assert.equal(isPortalVerified(null, null), false);
});

test("a fresh invite can be started and shows no score", () => {
  const overview = buildPortalOverview({
    candidates: [candidate()],
    sessions: [],
    interviews: [interview()],
  });
  const [a] = overview.assignments;
  assert.equal(a.status, "NOT_STARTED");
  assert.equal(a.startUrl, "/i/invite/tok-1");
  assert.equal(a.score, null);
  assert.equal(a.reportAvailable, false);
  assert.deepEqual(overview.stats, {
    invited: 1,
    completed: 0,
    pending: 1,
    averageScore: null,
    bestScore: null,
    lastChange: null,
  });
});

test("an in-progress invite offers Resume via the same link", () => {
  const overview = buildPortalOverview({
    candidates: [candidate({ sessionId: "sess-1" })],
    sessions: [session({ status: "IN_PROGRESS", completedAt: null, insights: null })],
    interviews: [interview()],
  });
  assert.equal(overview.assignments[0].status, "IN_PROGRESS");
  assert.equal(overview.assignments[0].startUrl, "/i/invite/tok-1");
});

test("completed interviews show score and report only when faculty share it", () => {
  const shared = buildPortalOverview({
    candidates: [candidate({ sessionId: "sess-1" })],
    sessions: [session()],
    interviews: [interview()],
  });
  assert.equal(shared.assignments[0].startUrl, null);
  assert.equal(shared.assignments[0].score, 7);
  assert.equal(shared.assignments[0].reportAvailable, true);
  assert.equal(shared.stats.averageScore, 7);
  assert.equal(shared.progress.length, 1);

  const hidden = buildPortalOverview({
    candidates: [candidate({ sessionId: "sess-1" })],
    sessions: [session()],
    interviews: [interview({ studentReportVisible: false })],
  });
  assert.equal(hidden.assignments[0].score, null);
  assert.equal(hidden.assignments[0].reportAvailable, false);
  assert.equal(hidden.attempts[0].score, null);
  assert.equal(hidden.progress.length, 0);
  assert.equal(hidden.stats.averageScore, null);
  assert.equal(hidden.stats.completed, 1, "completion still counts");
});

test("deactivated interviews cannot be started", () => {
  const overview = buildPortalOverview({
    candidates: [candidate()],
    sessions: [],
    interviews: [interview({ isActive: false })],
  });
  assert.equal(overview.assignments[0].startUrl, null);
});

test("public mock interviews offer a retake after completion; invite-only ones do not", () => {
  const publicOverview = buildPortalOverview({
    candidates: [candidate({ sessionId: "sess-1" })],
    sessions: [session()],
    interviews: [interview({ requireInvite: false, publicSlug: "dbms mock" })],
  });
  assert.equal(publicOverview.assignments[0].retakeUrl, "/i/dbms%20mock");

  const inviteOnly = buildPortalOverview({
    candidates: [candidate({ sessionId: "sess-1" })],
    sessions: [session()],
    interviews: [interview({ publicSlug: "dbms" })],
  });
  assert.equal(inviteOnly.assignments[0].retakeUrl, null);
});

test("progress is chronological and stats track average, best and last change", () => {
  const overview = buildPortalOverview({
    candidates: [],
    sessions: [
      session({
        id: "s3",
        startedAt: "2026-11-20T10:00:00Z",
        completedAt: "2026-11-20T10:20:00Z",
        insights: { questionEvaluations: [{ score: 8 }] },
      }),
      session({
        id: "s1",
        startedAt: "2026-11-01T10:00:00Z",
        completedAt: "2026-11-01T10:20:00Z",
        insights: { questionEvaluations: [{ score: 5 }] },
      }),
      session({
        id: "s2",
        startedAt: "2026-11-10T10:00:00Z",
        completedAt: "2026-11-10T10:20:00Z",
        insights: { criteriaEvaluations: [{ score: "6.5" }] },
      }),
      session({ id: "s4", status: "ABANDONED", completedAt: null, insights: null }),
    ],
    interviews: [interview()],
  });
  assert.deepEqual(overview.progress.map((p) => p.sessionId), ["s1", "s2", "s3"]);
  assert.equal(overview.stats.averageScore, 6.5);
  assert.equal(overview.stats.bestScore, 8);
  assert.equal(overview.stats.lastChange, 1.5);
  assert.equal(overview.stats.completed, 3);
  assert.equal(overview.attempts[0].sessionId, "s3", "attempts are newest first");
});

test("rows for interviews that no longer exist are dropped", () => {
  const overview = buildPortalOverview({
    candidates: [candidate({ interviewId: "gone" })],
    sessions: [session({ interviewId: "gone" })],
    interviews: [],
  });
  assert.equal(overview.assignments.length, 0);
  assert.equal(overview.attempts.length, 0);
});

test("to-do invites sort before completed ones", () => {
  const overview = buildPortalOverview({
    candidates: [
      candidate({ id: "done", sessionId: "sess-1", createdAt: "2026-11-05T00:00:00Z" }),
      candidate({ id: "todo", inviteToken: "tok-2", createdAt: "2026-11-01T00:00:00Z" }),
    ],
    sessions: [session()],
    interviews: [interview()],
  });
  assert.deepEqual(overview.assignments.map((a) => a.candidateId), ["todo", "done"]);
});

test("migration keeps student verification out of the user-editable profiles table", () => {
  const sql = readFileSync(
    new URL("../supabase/migrations/009_student_portal.sql", import.meta.url),
    "utf8",
  );
  assert.match(sql, /CREATE TABLE IF NOT EXISTS student_accounts/);
  assert.match(sql, /ALTER TABLE student_accounts ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /REVOKE ALL ON student_accounts FROM anon, authenticated/);
  assert.doesNotMatch(sql, /CREATE POLICY[^;]*student_accounts/);
  assert.doesNotMatch(sql, /ALTER TABLE profiles/i);
  assert.match(sql, /"studentReportVisible" boolean NOT NULL DEFAULT false/);
});
