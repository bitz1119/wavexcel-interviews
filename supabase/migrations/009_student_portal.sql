-- ============================================================
-- 009 — Student portal
--
-- Students get their own login and see the interviews they were invited to
-- (matched by email), their scores over time and, when faculty allow it,
-- their AI reports.
--
-- Student status and portal email verification live in a private table, not
-- in `profiles`: the "Users can update own profile" policy lets any signed-in
-- user rewrite their own profile row with the public key, so a flag there
-- could be self-granted. Only the server (service role) touches this table.
-- ============================================================

CREATE TABLE IF NOT EXISTS student_accounts (
  "userId"        uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Email the student proved they own with a one-time code. Portal data is
  -- shown only while this still equals the account's current email.
  "verifiedEmail" text,
  "verifiedAt"    timestamptz,
  "createdAt"     timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE student_accounts ENABLE ROW LEVEL SECURITY;
-- No policies on purpose: browser roles can neither read nor write it.
REVOKE ALL ON student_accounts FROM anon, authenticated;
GRANT ALL ON student_accounts TO service_role;

-- Faculty choose per interview whether students may open their AI report.
-- Off by default so existing interviews do not start exposing reports.
ALTER TABLE interviews
  ADD COLUMN IF NOT EXISTS "studentReportVisible" boolean NOT NULL DEFAULT false;

-- Portal lookups match invites and walk-in sessions by email, case-insensitively.
CREATE INDEX IF NOT EXISTS candidates_email_lower_idx
  ON candidates (lower(email));
CREATE INDEX IF NOT EXISTS sessions_participant_email_lower_idx
  ON sessions (lower("participantEmail"));

-- ── New-user trigger ────────────────────────────────────────
-- Same as 001, except student sign-ups (user metadata account_type=student)
-- get a student_accounts row instead of a personal organization and project.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  org_id  uuid;
  proj_id uuid;
BEGIN
  INSERT INTO public.profiles (id, email, name, avatar)
  VALUES (
    NEW.id,
    NEW.email,
    coalesce(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name'),
    NEW.raw_user_meta_data->>'avatar_url'
  )
  ON CONFLICT (id) DO UPDATE SET
    name   = coalesce(excluded.name, profiles.name),
    avatar = coalesce(excluded.avatar, profiles.avatar);

  IF NEW.raw_user_meta_data->>'account_type' = 'student' THEN
    INSERT INTO public.student_accounts ("userId")
    VALUES (NEW.id)
    ON CONFLICT ("userId") DO NOTHING;
    RETURN NEW;
  END IF;

  org_id  := gen_random_uuid();
  proj_id := gen_random_uuid();

  INSERT INTO public.organizations (id, name, slug, "ownerId")
  VALUES (org_id, 'Personal', 'personal-' || NEW.id::text, NEW.id)
  ON CONFLICT (slug) DO NOTHING;

  IF FOUND THEN
    INSERT INTO public.organization_members ("workspaceId", "userId", role)
    VALUES (org_id, NEW.id, 'OWNER');

    INSERT INTO public.projects (id, "organizationId", name, "createdBy")
    VALUES (proj_id, org_id, 'Default', NEW.id);
  END IF;

  RETURN NEW;
END;
$$;
