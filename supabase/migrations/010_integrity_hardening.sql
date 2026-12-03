-- ============================================================
-- 010 — Interview integrity hardening
--
-- 1. Hidden coding test cases.
--    The "Questions readable by owner or public interview" policy lets anyone
--    holding the public anon key read every column of a published interview's
--    questions, including "testCases" with the hidden cases used for grading.
--    RLS filters rows, not columns, so access to the column is removed with
--    column-level privileges: browser roles keep SELECT on every other column
--    and lose it on "testCases". The server uses the service role, which is
--    unaffected, so grading and the owner editor keep working.
--
-- 2. Anti-cheating log.
--    session.reportAntiCheatingViolation used read-modify-write on
--    sessions."antiCheatingLog", so concurrent events could overwrite each
--    other, and it accepted events after the session finished. The function
--    below appends atomically with jsonb || and only while IN_PROGRESS.
-- ============================================================

-- ── 1. questions."testCases": service role only ─────────────
REVOKE SELECT ON questions FROM anon, authenticated;

DO $$
DECLARE
  cols text;
BEGIN
  SELECT string_agg(format('%I', column_name), ', ' ORDER BY ordinal_position)
    INTO cols
    FROM information_schema.columns
   WHERE table_schema = 'public'
     AND table_name = 'questions'
     AND column_name <> 'testCases';
  EXECUTE format('GRANT SELECT (%s) ON questions TO anon, authenticated', cols);
END
$$;

GRANT SELECT ON questions TO service_role;

-- ── 2. Atomic, status-checked anti-cheating append ──────────
CREATE OR REPLACE FUNCTION public.append_anti_cheating_violation(
  p_session_id uuid,
  p_violation jsonb,
  p_max_entries integer DEFAULT 500
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status text;
  v_updated integer;
BEGIN
  SELECT status::text INTO v_status FROM sessions WHERE id = p_session_id;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;
  IF v_status <> 'IN_PROGRESS' THEN
    RETURN 'inactive';
  END IF;

  UPDATE sessions
     SET "antiCheatingLog" = COALESCE("antiCheatingLog", '[]'::jsonb) || jsonb_build_array(p_violation)
   WHERE id = p_session_id
     AND status = 'IN_PROGRESS'
     AND jsonb_array_length(COALESCE("antiCheatingLog", '[]'::jsonb)) < p_max_entries;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  IF v_updated = 0 THEN
    -- Either the log is full or the session finished in the meantime.
    SELECT status::text INTO v_status FROM sessions WHERE id = p_session_id;
    IF v_status <> 'IN_PROGRESS' THEN
      RETURN 'inactive';
    END IF;
    RETURN 'capped';
  END IF;
  RETURN 'ok';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.append_anti_cheating_violation(uuid, jsonb, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.append_anti_cheating_violation(uuid, jsonb, integer) TO service_role;
