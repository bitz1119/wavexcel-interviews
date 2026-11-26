
import { cookies } from "next/headers";
import { TRPCError } from "@trpc/server";

import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  SESSION_COOKIE_MAX_AGE_SECONDS,
  sessionCookieName,
  signSessionToken,
  validSessionIdsFromCookies,
  verifySessionToken,
} from "@/lib/session-token";
import { getOrgMembership, hasProjectAccess } from "./trpc";

export type SessionAccess = "participant" | "owner";

/** Grants this browser participant access to one session (httpOnly cookie). */
export async function issueSessionCookie(sessionId: string): Promise<void> {
  const jar = await cookies();
  jar.set(sessionCookieName(sessionId), signSessionToken(sessionId), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_COOKIE_MAX_AGE_SECONDS,
  });
}

export async function hasParticipantCookie(sessionId: string): Promise<boolean> {
  try {
    const jar = await cookies();
    return verifySessionToken(sessionId, jar.get(sessionCookieName(sessionId))?.value);
  } catch {
    return false;
  }
}

export async function participantSessionIds(): Promise<string[]> {
  const jar = await cookies();
  return validSessionIdsFromCookies(jar.getAll().map((c) => [c.name, c.value] as [string, string]));
}

type AccessCtx = {
  user: { id: string } | null | undefined;
  supabase?: SupabaseLike;
  /** Session ids this browser holds valid participant cookies for (set by createContext). */
  participantSessionIds?: string[];
};
type SupabaseLike = typeof supabaseAdmin;

/** True if the user belongs to the org (and project) that owns the session's interview. */
export async function isSessionOwner(
  sessionId: string,
  userId: string,
  supabase: SupabaseLike = supabaseAdmin,
): Promise<boolean> {
  const { data } = await supabase
    .from("sessions")
    .select("interview:interviews!inner(projectId, project:projects!inner(organizationId))")
    .eq("id", sessionId)
    .single();
  const interview = (data as { interview?: { projectId: string; project: { organizationId: string } } } | null)
    ?.interview;
  if (!interview) return false;
  const membership = await getOrgMembership(supabase, interview.project.organizationId, userId);
  if (!membership) return false;
  return hasProjectAccess(supabase, interview.projectId, userId);
}

export async function getSessionAccess(
  sessionId: string,
  ctx: AccessCtx,
): Promise<SessionAccess | null> {
  const participant = ctx.participantSessionIds
    ? ctx.participantSessionIds.includes(sessionId)
    : await hasParticipantCookie(sessionId);
  if (participant) return "participant";
  if (ctx.user && (await isSessionOwner(sessionId, ctx.user.id, ctx.supabase ?? supabaseAdmin))) {
    return "owner";
  }
  return null;
}

/** tRPC guard: throws FORBIDDEN unless the caller is the participant or an owner. */
export async function requireSessionAccess(
  sessionId: string,
  ctx: AccessCtx,
): Promise<SessionAccess> {
  const access = await getSessionAccess(sessionId, ctx);
  if (!access) {
    throw new TRPCError({ code: "FORBIDDEN", message: "You do not have access to this interview session." });
  }
  return access;
}

/** Route-handler guard: returns a 403 Response when access is missing. */
export async function sessionAccessError(
  sessionId: unknown,
  user?: { id: string } | null,
): Promise<Response | null> {
  if (typeof sessionId !== "string" || !sessionId) {
    return Response.json({ error: "sessionId is required" }, { status: 400 });
  }
  const access = await getSessionAccess(sessionId, { user: user ?? null }).catch(() => null);
  if (!access) {
    return Response.json({ error: "You do not have access to this interview session." }, { status: 403 });
  }
  return null;
}
