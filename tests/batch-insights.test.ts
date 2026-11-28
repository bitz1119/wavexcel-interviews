import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  computeBatchInsights,
  readinessFor,
  studentKey,
  studentsToCsv,
  type BatchSessionRow,
} from "../src/lib/insights/batch";

let n = 0;
function session(p: Partial<BatchSessionRow> & { score?: number; criteria?: Array<[string, number]> }): BatchSessionRow {
  n++;
  const { score, criteria, ...rest } = p;
  return {
    id: `s${n}`,
    interviewId: "i1",
    interviewTitle: "DSA Mock",
    status: "COMPLETED",
    participantName: "Student",
    participantEmail: "student@x.test",
    startedAt: `2026-01-${String(n).padStart(2, "0")}T10:00:00Z`,
    completedAt: `2026-01-${String(n).padStart(2, "0")}T10:30:00Z`,
    insights:
      score == null && !criteria
        ? null
        : {
            questionEvaluations: score == null ? [] : [{ score }],
            criteriaEvaluations: (criteria ?? []).map(([name, s]) => ({ name, score: s })),
          },
    antiCheatingLog: [],
    codeResults: {},
    ...rest,
  };
}

describe("readiness bands", () => {
  it("splits at 7.5 and 6", () => {
    assert.equal(readinessFor(7.5), "ready");
    assert.equal(readinessFor(7.4), "almost");
    assert.equal(readinessFor(6), "almost");
    assert.equal(readinessFor(5.9), "needs_work");
  });
});

describe("computeBatchInsights", () => {
  it("returns zeros for no data", () => {
    const r = computeBatchInsights([]);
    assert.equal(r.totals.students, 0);
    assert.equal(r.totals.avgScore, null);
    assert.equal(r.totals.readyShare, null);
    assert.deepEqual(r.students, []);
  });

  it("groups a student's sessions by email (case-insensitive) and tracks progress", () => {
    const r = computeBatchInsights([
      session({ participantEmail: "Asha@X.test", participantName: "Asha", score: 5, criteria: [["DBMS", 4], ["Communication", 6]] }),
      session({ participantEmail: "asha@x.test", participantName: "Asha K", score: 8, criteria: [["DBMS", 7], ["Communication", 9]] }),
    ]);
    assert.equal(r.totals.students, 1);
    const s = r.students[0]!;
    assert.equal(s.name, "Asha K", "latest name wins");
    assert.equal(s.firstScore, 5);
    assert.equal(s.latestScore, 8);
    assert.equal(s.trend, 3);
    assert.equal(s.readiness, "ready");
    assert.equal(s.weakestTopic, "DBMS", "weakest area comes from the latest session");
    assert.equal(s.history.length, 2);
  });

  it("uses each student's latest score for readiness and lists needs-work students first", () => {
    const r = computeBatchInsights([
      session({ participantEmail: "a@x.test", participantName: "A", score: 9 }),
      session({ participantEmail: "b@x.test", participantName: "B", score: 6.5 }),
      session({ participantEmail: "c@x.test", participantName: "C", score: 4 }),
      session({ participantEmail: "d@x.test", participantName: "D", status: "IN_PROGRESS" }),
    ]);
    assert.deepEqual(r.readiness, { ready: 1, almost: 1, needs_work: 1 });
    assert.equal(r.totals.students, 4);
    assert.equal(r.totals.assessedStudents, 3);
    assert.equal(r.totals.needsAttention, 1);
    assert.equal(r.totals.inProgressSessions, 1);
    assert.equal(r.totals.avgScore, 6.5);
    assert.ok(Math.abs(r.totals.readyShare! - 1 / 3) < 1e-9);
    assert.deepEqual(r.students.map((s) => s.name), ["C", "B", "A", "D"]);
  });

  it("ranks topics weakest first and ignores topics seen only once", () => {
    const r = computeBatchInsights([
      session({ participantEmail: "a@x.test", criteria: [["DBMS", 4], ["OS", 8], ["Rare", 1]] }),
      session({ participantEmail: "b@x.test", criteria: [["DBMS", 6], ["OS", 9]] }),
    ]);
    assert.deepEqual(r.topics.map((t) => t.name), ["DBMS", "OS"]);
    assert.equal(r.topics[0]!.avgScore, 5);
    assert.equal(r.topics[0]!.lowShare, 0.5);
  });

  it("joins department from candidates and counts integrity flags and coding results", () => {
    const r = computeBatchInsights(
      [
        session({
          participantEmail: "a@x.test",
          score: 7,
          antiCheatingLog: [{ type: "paste" }, { type: "second_voice" }, { type: "looking_away" }, { type: "proctoring_unavailable" }],
          codeResults: { q1: { language: "python", passed: 3, total: 4, status: "failed", attempts: 2, submittedAt: "", cases: [] } },
        }),
        session({
          participantEmail: "b@x.test",
          score: 8,
          insights: { questionEvaluations: [{ score: 8 }], integrityAssessment: { readAloudLikelihood: "high" } },
        }),
      ],
      [
        { email: "A@x.test", major: "B.Tech CSE", graduationYear: 2026 },
        { email: "b@x.test", major: "B.Tech IT", graduationYear: 2026 },
      ],
    );
    const a = r.students.find((s) => s.email === "a@x.test")!;
    assert.equal(a.major, "B.Tech CSE");
    assert.equal(a.integrityFlags, 3, "neutral notices are not flags");
    assert.equal(a.codingPassRate, 0.75);
    assert.equal(r.totals.codingPassRate, 0.75);
    assert.equal(r.totals.integrityFlaggedStudents, 2, "3+ flags or suspected read-aloud");
    assert.deepEqual(r.byMajor.map((m) => m.name).sort(), ["B.Tech CSE", "B.Tech IT"]);
    assert.equal(r.byInterview[0]!.completedSessions, 2);
  });

  it("falls back to name, then session id, when there is no email", () => {
    assert.equal(studentKey({ id: "s1", participantEmail: null, participantName: " Ravi " }), "n:ravi");
    assert.equal(studentKey({ id: "s1", participantEmail: "", participantName: null }), "s:s1");
  });
});

describe("studentsToCsv", () => {
  it("quotes commas and neutralises spreadsheet formulas", () => {
    const r = computeBatchInsights([
      session({ participantEmail: "a@x.test", participantName: "=HYPERLINK(\"http://evil\")", score: 8 }),
      session({ participantEmail: "b@x.test", participantName: "Rao, Priya", score: 5 }),
    ]);
    const csv = studentsToCsv(r.students);
    const lines = csv.split("\n");
    assert.match(lines[0]!, /^Name,Email,Department\/Major/);
    assert.ok(csv.includes('"Rao, Priya"'));
    assert.ok(csv.includes(`"'=HYPERLINK(""http://evil"")"`));
    assert.ok(!/,=HYPERLINK/.test(csv));
    assert.equal(lines.length, 3);
  });
});
