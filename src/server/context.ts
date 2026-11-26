import { supabaseAdmin } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { cookies, headers } from "next/headers";
import { validSessionIdsFromCookies } from "@/lib/session-token";

export async function createContext() {
  const serverClient = await createClient();

  let user = null;
  try {
    const { data } = await serverClient.auth.getUser();
    user = data.user;
  } catch {
    // Suppress auth errors (e.g., invalid cookies on public pages)
  }

  if (!user) {
    try {
      const authorization = (await headers()).get("authorization");
      if (authorization?.startsWith("Bearer ")) {
        const { data } = await serverClient.auth.getUser(
          authorization.slice(7),
        );
        user = data.user;
      }
    } catch {
      // Suppress Bearer token errors
    }
  }

  let participantSessionIds: string[] = [];
  try {
    const jar = await cookies();
    participantSessionIds = validSessionIdsFromCookies(
      jar.getAll().map((c) => [c.name, c.value] as [string, string]),
    );
  } catch {
    // No request cookies (e.g. server-side callers)
  }

  let clientIp = "unknown";
  try {
    const h = await headers();
    clientIp = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip")?.trim() || "unknown";
  } catch {
    // No request headers (e.g. server-side callers)
  }

  return {
    user,
    supabase: supabaseAdmin,
    clientIp,
    participantSessionIds: participantSessionIds as string[] | undefined,
  };
}

export type Context = Omit<Awaited<ReturnType<typeof createContext>>, "participantSessionIds" | "clientIp"> & {
  participantSessionIds?: string[];
  clientIp?: string;
};
