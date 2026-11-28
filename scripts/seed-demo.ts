/**
 * Seeds a ready-to-pitch demo college account.
 *
 *   npm run seed:demo
 *
 * Creates (or resets) a faculty login with:
 *   - an organization "Demo Institute of Technology" and a "Campus Placements 2026" project
 *   - three subject mock interviews built from the Subject Library
 *   - invited students, most of them with completed interviews, transcripts and
 *     AI scorecards (per-question scores, criteria scores, strengths, improvements)
 *
 * The scorecards are sample data written by this script, so the demo works
 * without any AI keys. Real interviews are scored by the configured LLM.
 *
 * Reads SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from .env.local / .env.
 * DEMO_EMAIL (default demo@wavexcel.test) and DEMO_PASSWORD (default: random,
 * printed at the end) can override the login. DEMO_STUDENT_PASSWORD sets the demo
 * student's password (default: random, printed). Re-running resets the demo data.
 * Never run this against a production database.
 */
import { randomBytes } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";

import { buildSubjectInterview, type SubjectLevel } from "../src/lib/subject-catalog";

config({ path: ".env.local" });
config({ path: ".env" });

const SUPABASE_URL = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const DEMO_EMAIL = (process.env.DEMO_EMAIL ?? "demo@wavexcel.test").toLowerCase();
const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? `Demo-${randomBytes(6).toString("hex")}`;
/** Demo student = seeded student #2 (Priya Nair), so the portal shows her real history. */
const DEMO_STUDENT_INDEX = 1;
const DEMO_STUDENT_PASSWORD = process.env.DEMO_STUDENT_PASSWORD ?? `Student-${randomBytes(6).toString("hex")}`;
const ORG_NAME = "Demo Institute of Technology";
const PROJECT_NAME = "Campus Placements 2026";

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error("Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY. Fill in .env.local first (see docs/ENV_SETUP.md).");
  process.exit(1);
}
if (!/^(https?:\/\/)(127\.0\.0\.1|localhost)(:\d+)?/.test(SUPABASE_URL) && process.env.ALLOW_REMOTE_DEMO_SEED !== "1") {
  console.error(
    `Refusing to seed ${SUPABASE_URL}: it is not a local database.\n` +
      "Set ALLOW_REMOTE_DEMO_SEED=1 only for a dedicated demo/staging project.",
  );
  process.exit(1);
}

const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

function must<T>(result: { data: T; error: { message: string } | null }, what: string): T {
  if (result.error) throw new Error(`${what}: ${result.error.message}`);
  return result.data;
}

const token = () => randomBytes(16).toString("base64url");
const daysAgo = (d: number, h = 10) => {
  const t = new Date();
  t.setDate(t.getDate() - d);
  t.setHours(h, 0, 0, 0);
  return t;
};

/* ── Demo content ──────────────────────────────────────────── */

type Ability = "excellent" | "good" | "average" | "weak";

const STUDENTS: Array<{ name: string; major: string; ability: Ability | "invited" | "in-progress" }> = [
  { name: "Aarav Sharma", major: "B.Tech CSE", ability: "excellent" },
  { name: "Priya Nair", major: "B.Tech CSE", ability: "good" },
  { name: "Rohan Gupta", major: "B.Tech IT", ability: "average" },
  { name: "Sneha Iyer", major: "B.Tech CSE", ability: "good" },
  { name: "Karan Mehta", major: "B.Tech IT", ability: "weak" },
  { name: "Ananya Reddy", major: "B.Tech CSE", ability: "excellent" },
  { name: "Vikram Singh", major: "B.Tech CSE", ability: "in-progress" },
  { name: "Ishita Verma", major: "B.Tech IT", ability: "invited" },
];

const INTERVIEWS: Array<{
  subjects: string[];
  level: SubjectLevel;
  perSubject: number;
  title: string;
  students: number[];
  /** Students invited to this interview who have not started it yet. */
  pendingFor?: number[];
}> = [
  { subjects: ["dsa", "dbms"], level: 2, perSubject: 3, title: "CSE Placement Drive — DSA & DBMS", students: [0, 1, 2, 3, 4, 5, 6, 7] },
  { subjects: ["hr-interview", "communication"], level: 1, perSubject: 3, title: "HR Round Practice — Final Year", students: [0, 1, 2, 4, 5] },
  { subjects: ["os", "cn"], level: 2, perSubject: 2, title: "Core CS Viva — OS & Networks", students: [1, 3, 5] },
  {
    subjects: ["oop", "aptitude"],
    level: 2,
    perSubject: 3,
    title: "OOP & Aptitude — Mock 2",
    students: [1, 0, 3],
    pendingFor: [1, 0, 3],
  },
];

/** Sample auto-graded results for CODING questions with test cases. */
function codeResultsFor(
  ability: Ability,
  answered: Array<{ id: string; testCases: Array<{ hidden: boolean }> | null }>,
  at: Date,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const q of answered) {
    const cases = q.testCases ?? [];
    if (cases.length === 0) continue;
    const total = cases.length;
    const passed = { excellent: total, good: total - 1, average: Math.ceil(total / 2), weak: 1 }[ability];
    const attempts = { excellent: 1, good: 2, average: 3, weak: 4 }[ability];
    // Visible cases pass first; the misses are the hidden edge cases.
    out[q.id] = {
      language: "python",
      passed,
      total,
      status: passed === total ? "passed" : "failed",
      attempts,
      submittedAt: at.toISOString(),
      cases: cases.map((c, i) => ({
        passed: i < passed,
        status: i < passed ? "passed" : ability === "weak" && i === total - 1 ? "time_limit" : "wrong_answer",
        timeMs: 20 + i * 7,
        hidden: c.hidden,
      })),
    };
  }
  return out;
}

const SCORE_RANGE: Record<Ability, [number, number]> = {
  excellent: [8, 10],
  good: [7, 8],
  average: [5, 7],
  weak: [3, 5],
};

const ANSWERS: Record<Ability, (q: string) => string> = {
  excellent: (q) =>
    `Let me structure this. ${q.split("?")[0].replace(/^(What|How|Explain|Tell me|Describe|Why)\s*/i, "")} — first the core idea, then a concrete example from my project, and finally the trade-offs. In my final-year project we hit exactly this, so I measured both approaches and chose the one that kept latency under 100 ms.`,
  good: () =>
    "The main idea is clear to me. I would start with the basic definition, then give an example. In my internship I used this approach and it worked well, though I didn't compare it with alternatives in detail.",
  average: () =>
    "I think it is mainly about the definition we studied in class. I have used it a little in lab assignments, but I am not fully sure about the edge cases.",
  weak: () => "Sorry, I remember the name but not the details. I think it is related to the topic we covered in the third semester.",
};

const EVALUATION: Record<Ability, { evaluation: string; highlights: string[]; improvements: string[] }> = {
  excellent: {
    evaluation: "Clear, well-structured answer that moved from concept to a real example and discussed trade-offs without prompting.",
    highlights: ["Structured the answer before diving in", "Backed the claim with a measured project result"],
    improvements: ["Could mention one more alternative approach"],
  },
  good: {
    evaluation: "Correct core understanding with a relevant example; trade-offs were only touched on after a follow-up.",
    highlights: ["Accurate definition", "Relevant internship example"],
    improvements: ["Compare at least two approaches", "Quantify the outcome"],
  },
  average: {
    evaluation: "Partially correct. The answer stayed close to textbook wording and struggled when probed on edge cases.",
    highlights: ["Knew the basic definition"],
    improvements: ["Practise explaining with a concrete example", "Revise edge cases and complexity"],
  },
  weak: {
    evaluation: "The student could not explain the concept; follow-up hints did not lead to a correct answer.",
    highlights: ["Stayed calm and honest about gaps"],
    improvements: ["Revisit fundamentals of this topic", "Practise answering in a structured way (definition → example → trade-off)"],
  },
};

const SUMMARY: Record<Ability, string> = {
  excellent:
    "Outstanding performance. The student answered with structure and depth, consistently linking concepts to real project work and discussing trade-offs. Communication was confident and concise. Ready for top-tier technical rounds.",
  good:
    "Solid performance with correct fundamentals and relevant examples. Answers became stronger after follow-up questions. With more practice comparing approaches and quantifying results, the student should do well in campus drives.",
  average:
    "Mixed performance. The student knows the definitions but relies on textbook phrasing and found edge cases difficult. Recommended: targeted revision and two more mock interviews before placements.",
  weak:
    "The student found most questions difficult and could not explain core concepts even with hints. Recommended: revise fundamentals with faculty support and retake this mock interview in two weeks.",
};

/** Sample AI-proctoring alerts so the integrity log can be shown in a demo. */
const PROCTORING_LOG: Record<Ability, (startMs: number, k: number) => Array<Record<string, unknown>>> = {
  excellent: () => [],
  good: (t, k) => (k % 2 ? [] : [{ type: "looking_away", timestamp: t + 200_000, durationMs: 4500, detail: "Student looked away from the screen" }]),
  average: (t) => [
    { type: "looking_away", timestamp: t + 180_000, durationMs: 5200, detail: "Student looked away from the screen" },
    { type: "page_departure", timestamp: t + 260_000 },
  ],
  weak: (t) => [
    { type: "looking_away", timestamp: t + 120_000, durationMs: 6100, detail: "Student looked away from the screen" },
    { type: "looking_away", timestamp: t + 240_000, durationMs: 4800, detail: "Student looked away from the screen" },
    { type: "second_voice", timestamp: t + 300_000, durationMs: 3200, detail: "Speech detected while the student's lips were not moving" },
    { type: "multiple_faces", timestamp: t + 330_000, durationMs: 2100, detail: "More than one person visible on camera" },
  ],
};

const INTEGRITY: Record<Ability, { readAloudLikelihood: string; signals: string[]; notes: string }> = {
  excellent: { readAloudLikelihood: "low", signals: [], notes: "No concerns." },
  good: { readAloudLikelihood: "low", signals: [], notes: "No concerns." },
  average: { readAloudLikelihood: "low", signals: [], notes: "No concerns." },
  weak: {
    readAloudLikelihood: "medium",
    signals: [
      "One answer switched to polished, written-style phrasing unlike the rest of the interview",
      "A long pause was followed by a fluent textbook definition that ignored the follow-up asked",
    ],
    notes: "Possible reading from another source on one answer; review the recording together with the proctoring alerts.",
  },
};

function scoreFor(ability: Ability, i: number): number {
  const [lo, hi] = SCORE_RANGE[ability];
  return lo + ((i * 7 + lo) % (hi - lo + 1));
}

/** Later mock interviews score a little higher, so the demo shows students improving. */
function grown(score: number, ability: Ability, interviewIndex: number): number {
  const step = ability === "excellent" ? 0 : interviewIndex - 1;
  return Math.max(1, Math.min(10, score + step));
}

/* ── Seeding ───────────────────────────────────────────────── */

async function ensureDemoUser(): Promise<string> {
  const { data: profile } = await db.from("profiles").select("id").eq("email", DEMO_EMAIL).maybeSingle();
  if (profile?.id) {
    const { error } = await db.auth.admin.updateUserById(profile.id as string, {
      password: DEMO_PASSWORD,
      email_confirm: true,
    });
    if (error) throw new Error(`reset demo password: ${error.message}`);
    return profile.id as string;
  }
  const { data, error } = await db.auth.admin.createUser({
    email: DEMO_EMAIL,
    password: DEMO_PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: "Dr. Meera Kapoor (Placement Cell)" },
  });
  if (error || !data.user) throw new Error(`create demo user: ${error?.message ?? "no user returned"}`);
  return data.user.id;
}

/** Email the seed gives a student (matches candidates/sessions). */
function studentEmail(name: string): string {
  return `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@student.demo-institute.test`;
}

/**
 * Student-portal login for one seeded student. Created as a student account
 * (no organization) with the email already verified, so the portal opens
 * straight away instead of asking for a one-time code.
 */
async function ensureDemoStudent(): Promise<string> {
  const student = STUDENTS[DEMO_STUDENT_INDEX]!;
  const email = studentEmail(student.name);
  const { data: profile } = await db.from("profiles").select("id").eq("email", email).maybeSingle();
  let userId = profile?.id as string | undefined;
  if (userId) {
    const { error } = await db.auth.admin.updateUserById(userId, {
      password: DEMO_STUDENT_PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: student.name, account_type: "student" },
    });
    if (error) throw new Error(`reset demo student: ${error.message}`);
  } else {
    const { data, error } = await db.auth.admin.createUser({
      email,
      password: DEMO_STUDENT_PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: student.name, account_type: "student" },
    });
    if (error || !data.user) throw new Error(`create demo student: ${error?.message ?? "no user returned"}`);
    userId = data.user.id;
  }
  must(
    await db
      .from("student_accounts")
      .upsert({ userId, verifiedEmail: email, verifiedAt: new Date().toISOString() }, { onConflict: "userId" }),
    "verify demo student",
  );
  return email;
}

async function main() {
  const userId = await ensureDemoUser();

  // The signup trigger creates a personal organization + "Default" project.
  const membership = must(
    await db.from("organization_members").select("workspaceId").eq("userId", userId).eq("role", "OWNER").limit(1).single(),
    "find organization",
  ) as { workspaceId: string };
  const orgId = membership.workspaceId;
  must(await db.from("organizations").update({ name: ORG_NAME }).eq("id", orgId), "rename organization");
  must(await db.from("profiles").update({ name: "Dr. Meera Kapoor (Placement Cell)" }).eq("id", userId), "update profile");

  const project = must(
    await db.from("projects").select("id").eq("organizationId", orgId).order("createdAt").limit(1).single(),
    "find project",
  ) as { id: string };
  must(await db.from("projects").update({ name: PROJECT_NAME }).eq("id", project.id), "rename project");

  // Reset previous demo data (sessions, questions and candidates cascade).
  const { data: oldInterviews } = await db.from("interviews").select("id").eq("userId", userId);
  const oldIds = (oldInterviews ?? []).map((i) => i.id as string);
  if (oldIds.length > 0) {
    must(await db.from("sessions").delete().in("interviewId", oldIds), "clear old sessions");
    must(await db.from("interviews").delete().in("id", oldIds), "clear old interviews");
  }

  let sessionCount = 0;
  for (const [index, spec] of INTERVIEWS.entries()) {
    const tpl = buildSubjectInterview({
      subjectIds: spec.subjects,
      level: spec.level,
      questionsPerSubject: spec.perSubject,
      title: spec.title,
    });
    const interview = must(
      await db
        .from("interviews")
        .insert({
          title: tpl.title,
          description: tpl.description,
          objective: tpl.objective,
          aiTone: tpl.aiTone,
          followUpDepth: tpl.followUpDepth,
          assessmentCriteria: tpl.assessmentCriteria,
          chatEnabled: true,
          voiceEnabled: true,
          videoEnabled: true,
          timeLimitMinutes: tpl.timeLimitMinutes ?? null,
          aiName: "Wave",
          projectId: project.id,
          userId,
          requireInvite: true,
          isActive: true,
          publicSlug: `demo-${index + 1}-${randomBytes(3).toString("hex")}`,
          antiCheatingEnabled: true,
          // The demo student can open her AI reports in the student portal.
          studentReportVisible: true,
          createdAt: daysAgo(14 - index * 2).toISOString(),
        })
        .select("id")
        .single(),
      "create interview",
    ) as { id: string };

    const questions = must(
      await db
        .from("questions")
        .insert(
          tpl.questions.map((q) => ({
            interviewId: interview.id,
            text: q.text,
            type: q.type,
            order: q.order,
            isRequired: q.isRequired ?? true,
            probeOnShort: q.probeOnShort ?? true,
            options: q.options ?? null,
            description: q.description ?? null,
            starterCode: q.starterCode ?? null,
            testCases: q.testCases ?? null,
          })),
        )
        .select("id, text, order, testCases"),
      "create questions",
    ) as Array<{ id: string; text: string; order: number; testCases: Array<{ hidden: boolean }> | null }>;
    questions.sort((a, b) => a.order - b.order);

    for (const [k, studentIndex] of spec.students.entries()) {
      const student = STUDENTS[studentIndex]!;
      const email = studentEmail(student.name);
      const candidate = must(
        await db
          .from("candidates")
          .insert({
            interviewId: interview.id,
            name: student.name,
            email,
            school: ORG_NAME,
            major: student.major,
            graduationYear: 2026,
            inviteToken: token(),
          })
          .select("id")
          .single(),
        "create candidate",
      ) as { id: string };

      if (student.ability === "invited" || spec.pendingFor?.includes(studentIndex)) continue;

      const started = daysAgo(10 - index * 2 - (k % 4), 9 + (k % 6));
      const inProgress = student.ability === "in-progress";
      const ability: Ability = student.ability === "in-progress" ? "good" : student.ability;
      const answered = inProgress ? questions.slice(0, 2) : questions;
      const duration = answered.length * 150 + k * 40;
      const completed = new Date(started.getTime() + duration * 1000);

      const questionEvaluations = answered.map((q, i) => ({
        question: q.text,
        score: grown(scoreFor(ability, i + k), ability, index),
        ...EVALUATION[ability],
      }));
      const criteriaEvaluations = tpl.assessmentCriteria.map((c, i) => ({
        name: c.name,
        score: grown(scoreFor(ability, i + k + 1), ability, index),
        reasoning: EVALUATION[ability].evaluation,
      }));

      const session = must(
        await db
          .from("sessions")
          .insert({
            interviewId: interview.id,
            participantName: student.name,
            participantEmail: email,
            status: inProgress ? "IN_PROGRESS" : "COMPLETED",
            modeUsed: k % 3 === 0 ? "CHAT" : "VOICE",
            currentQuestionId: answered[answered.length - 1]?.id ?? null,
            startedAt: started.toISOString(),
            lastActivityAt: completed.toISOString(),
            completedAt: inProgress ? null : completed.toISOString(),
            totalDurationSeconds: duration,
            activitySegments: [{ enteredAt: started.toISOString(), leftAt: inProgress ? null : completed.toISOString() }],
            antiCheatingLog: PROCTORING_LOG[ability](started.getTime(), k),
            codeResults: codeResultsFor(ability, answered, completed),
            ...(inProgress
              ? {}
              : {
                  summary: SUMMARY[ability],
                  themes: tpl.assessmentCriteria.slice(0, 3).map((c) => c.name),
                  sentiment: {
                    overall: ability === "weak" ? "neutral" : "positive",
                    details: ability === "weak" ? "Engaged but hesitant on technical depth." : "Engaged and confident throughout.",
                  },
                  insights: {
                    keyInsights: [EVALUATION[ability].evaluation, ...EVALUATION[ability].improvements],
                    questionEvaluations,
                    criteriaEvaluations,
                    toneAnalysis: {
                      overall: ability === "excellent" || ability === "good" ? "confident" : ability === "average" ? "neutral" : "hesitant",
                      details:
                        ability === "weak"
                          ? "Frequent pauses and hedging (\"I think\", \"not sure\")."
                          : "Direct answers with few filler words.",
                      segments: [],
                    },
                    integrityAssessment: INTEGRITY[ability],
                  },
                }),
          })
          .select("id")
          .single(),
        "create session",
      ) as { id: string };

      const messages = answered.flatMap((q, i) => {
        const askedAt = new Date(started.getTime() + i * 150_000);
        return [
          { sessionId: session.id, role: "ASSISTANT", content: i === 0 ? `Hi ${student.name.split(" ")[0]}, I'm Wave. Let's begin. ${q.text}` : q.text, questionId: q.id, timestamp: askedAt.toISOString() },
          { sessionId: session.id, role: "USER", content: ANSWERS[ability](q.text), questionId: q.id, timestamp: new Date(askedAt.getTime() + 60_000).toISOString() },
        ];
      });
      if (!inProgress) {
        messages.push({
          sessionId: session.id,
          role: "ASSISTANT",
          content: "Thank you, that's the end of the interview. Your report will be shared with your placement cell.",
          questionId: answered[answered.length - 1]!.id,
          timestamp: completed.toISOString(),
        });
      }
      must(await db.from("messages").insert(messages.map((m) => ({ ...m, wordCount: m.content.split(/\s+/).length }))), "create messages");
      must(await db.from("candidates").update({ sessionId: session.id }).eq("id", candidate.id), "link candidate");
      sessionCount += 1;
    }
  }

  const demoStudentEmail = await ensureDemoStudent();

  console.log("\n✅ WaveXcel demo account is ready\n");
  console.log(`   Login:     ${DEMO_EMAIL}`);
  console.log(`   Password:  ${DEMO_PASSWORD}${process.env.DEMO_PASSWORD ? "  (from DEMO_PASSWORD)" : ""}`);
  console.log(`   Org:       ${ORG_NAME} → ${PROJECT_NAME}`);
  console.log(`   Created:   ${INTERVIEWS.length} subject interviews, ${STUDENTS.length} students, ${sessionCount} interview sessions\n`);
  console.log("✅ Demo student (student portal)\n");
  console.log(`   Login:     ${demoStudentEmail}`);
  console.log(`   Password:  ${DEMO_STUDENT_PASSWORD}${process.env.DEMO_STUDENT_PASSWORD ? "  (from DEMO_STUDENT_PASSWORD)" : ""}`);
  console.log(`   Sees:      her past mock interviews, scores over time, AI reports, and one new invite to take\n`);
  console.log("   Both use the same login page (/login); students land on the student portal.\n");
}

main().catch((err) => {
  console.error("Demo seed failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
