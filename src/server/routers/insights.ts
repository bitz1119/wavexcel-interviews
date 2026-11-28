import { z } from "zod";

import { computeBatchInsights, type BatchCandidateRow, type BatchSessionRow } from "@/lib/insights/batch";
import { filterAccessibleProjectIds, hasProjectAccess, protectedProcedure, router } from "../trpc";

/** Upper bound on rows aggregated per request (a large campus drive is a few thousand). */
const MAX_SESSIONS = 10_000;

export const insightsRouter = router({
  /** Placement-readiness dashboard for the projects (batches) this user can access. */
  batch: protectedProcedure
    .input(
      z.object({
        projectId: z.string().uuid().optional(),
        interviewIds: z.array(z.string().uuid()).max(100).optional(),
        sinceDays: z.number().int().min(1).max(3650).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const empty = { interviews: [] as Array<{ id: string; title: string }>, ...computeBatchInsights([]), truncated: false };

      let projectIds: string[];
      if (input.projectId) {
        projectIds = (await hasProjectAccess(ctx.supabase, input.projectId, ctx.user.id)) ? [input.projectId] : [];
      } else {
        const { data: memberships } = await ctx.supabase
          .from("organization_members")
          .select("workspaceId")
          .eq("userId", ctx.user.id);
        const orgIds = (memberships ?? []).map((m: { workspaceId: string }) => m.workspaceId);
        if (orgIds.length === 0) return empty;
        const { data: projects } = await ctx.supabase.from("projects").select("id").in("organizationId", orgIds);
        projectIds = await filterAccessibleProjectIds(
          ctx.supabase,
          (projects ?? []).map((p: { id: string }) => p.id),
          ctx.user.id,
        );
      }
      if (projectIds.length === 0) return empty;

      const { data: interviewRows } = await ctx.supabase
        .from("interviews")
        .select("id, title")
        .in("projectId", projectIds)
        .order("createdAt", { ascending: false });
      const interviews = (interviewRows ?? []) as Array<{ id: string; title: string }>;
      const titles = new Map(interviews.map((i) => [i.id, i.title]));
      // Only interviews in the accessible projects can be selected.
      const selected = input.interviewIds?.length
        ? input.interviewIds.filter((id) => titles.has(id))
        : interviews.map((i) => i.id);
      if (selected.length === 0) return { ...empty, interviews };

      let q = ctx.supabase
        .from("sessions")
        .select(
          "id, interviewId, status, participantName, participantEmail, startedAt, completedAt, insights, antiCheatingLog, codeResults",
        )
        .in("interviewId", selected)
        .order("startedAt", { ascending: false })
        .limit(MAX_SESSIONS);
      if (input.sinceDays) {
        q = q.gte("startedAt", new Date(Date.now() - input.sinceDays * 86_400_000).toISOString());
      }
      const { data: sessionRows } = await q;
      const sessions: BatchSessionRow[] = ((sessionRows ?? []) as Array<Omit<BatchSessionRow, "interviewTitle">>).map(
        (s) => ({ ...s, interviewTitle: titles.get(s.interviewId) ?? "Interview" }),
      );

      const { data: candidateRows } = await ctx.supabase
        .from("candidates")
        .select("email, major, graduationYear")
        .in("interviewId", selected);

      return {
        interviews,
        truncated: sessions.length >= MAX_SESSIONS,
        ...computeBatchInsights(sessions, (candidateRows ?? []) as BatchCandidateRow[]),
      };
    }),
});
