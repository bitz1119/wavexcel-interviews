-- ============================================================
-- 007 — Security hardening
--
-- All interview traffic from students goes through the Next.js server, which
-- uses the service-role key (bypasses RLS) and checks a signed session cookie.
-- The browser's anon/authenticated keys therefore never need to read or write
-- candidates, sessions, messages or interview media directly. These policies
-- previously let anyone holding the public anon key:
--   * list every invited student (names, emails, phones, invite tokens),
--   * update any session row and insert messages into any active session,
--   * create sessions that skip the invite-only check,
--   * (as any signed-up user) read every recording, screenshot and whiteboard.
-- ============================================================

-- ── Candidates: owners only ─────────────────────────────────
DROP POLICY IF EXISTS "Candidates readable by owner or invite token" ON candidates;

CREATE POLICY "Candidates readable by interview owner"
  ON candidates FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM interviews
      WHERE interviews.id = candidates."interviewId"
        AND interviews."userId" = (SELECT auth.uid())
    )
  );

-- ── Sessions: no direct anonymous writes ────────────────────
DROP POLICY IF EXISTS "Anyone can create sessions for public interviews" ON sessions;
DROP POLICY IF EXISTS "Session participants can update own session" ON sessions;

-- ── Messages: no direct anonymous inserts ───────────────────
DROP POLICY IF EXISTS "Anyone can insert messages into active sessions" ON messages;

-- ── Session-creating RPCs: server (service role) only ───────
-- create_interview_session does not enforce invite-only interviews; the
-- server does that before calling it, so clients must not call it directly.
REVOKE EXECUTE ON FUNCTION public.create_interview_session(uuid, text, text, "InterviewMode", uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.create_invite_session(text, "InterviewMode", uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_interview_session(uuid, text, text, "InterviewMode", uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_invite_session(text, "InterviewMode", uuid) TO service_role;

-- ── Interview media: server (service role) only ─────────────
-- Uploads go through /api/session/upload and playback uses server-issued
-- signed URLs, so no browser role needs bucket-wide access.
DROP POLICY IF EXISTS "Authenticated users can upload whiteboards" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can read whiteboards" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can upload recordings" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can read recordings" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can upload screenshots" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can read screenshots" ON storage.objects;
