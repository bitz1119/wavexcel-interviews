-- Code runner: test cases on coding questions and graded results per session.
--
-- questions."testCases": [{ "input": text, "expectedOutput": text, "hidden": bool }]
--   stdin/stdout cases (HackerRank style). Hidden cases are never sent to students.
-- sessions."codeResults": { "<questionId>": { language, passed, total, attempts,
--   submittedAt, cases: [{ passed, status, timeMs, hidden }] } }

ALTER TABLE questions ADD COLUMN IF NOT EXISTS "testCases" jsonb;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS "codeResults" jsonb NOT NULL DEFAULT '{}'::jsonb;
