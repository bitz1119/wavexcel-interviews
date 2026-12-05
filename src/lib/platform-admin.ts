/**
 * Platform admins: the people who run this WaveXcel installation (not an
 * institute's org admins). Listed by email in ADMIN_EMAILS, comma-separated.
 * Used for platform-level pages such as /admin/demo-requests.
 */
export function platformAdminEmails(env: Record<string, string | undefined> = process.env): Set<string> {
  return new Set(
    (env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function isPlatformAdmin(
  email: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!email) return false;
  return platformAdminEmails(env).has(email.trim().toLowerCase());
}
