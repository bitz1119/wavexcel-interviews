import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { DEMO_STATUSES } from "@/lib/demo-request";
import { isPlatformAdmin } from "@/lib/platform-admin";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { middleware, protectedProcedure, router } from "../trpc";

/** Platform admins only (ADMIN_EMAILS). Others get NOT_FOUND so the page isn't revealed. */
const requirePlatformAdmin = middleware(async ({ ctx, next }) => {
  const email = (ctx as { user?: { email?: string | null } }).user?.email;
  if (!isPlatformAdmin(email)) throw new TRPCError({ code: "NOT_FOUND" });
  return next();
});

const adminProcedure = protectedProcedure.use(requirePlatformAdmin);

export interface DemoRequestRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  institution: string;
  role: string | null;
  student_count: string | null;
  message: string | null;
  status: (typeof DEMO_STATUSES)[number];
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export const adminRouter = router({
  /** Lets the sidebar show the Admin link only to platform admins. */
  me: protectedProcedure.query(({ ctx }) => ({ isPlatformAdmin: isPlatformAdmin(ctx.user.email) })),

  demoRequests: router({
    list: adminProcedure.query(async () => {
      const { data, error } = await supabaseAdmin
        .from("demo_requests")
        .select("id, name, email, phone, institution, role, student_count, message, status, notes, \"createdAt\", \"updatedAt\"")
        .order("createdAt", { ascending: false })
        .limit(2000);
      if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Could not load demo requests" });
      return (data ?? []) as DemoRequestRow[];
    }),

    update: adminProcedure
      .input(
        z
          .object({
            id: z.string().uuid(),
            status: z.enum(DEMO_STATUSES).optional(),
            notes: z.string().max(4000).optional(),
          })
          .refine((v) => v.status !== undefined || v.notes !== undefined, "Nothing to update"),
      )
      .mutation(async ({ input }) => {
        const patch: Record<string, unknown> = { updatedAt: new Date().toISOString() };
        if (input.status !== undefined) patch.status = input.status;
        if (input.notes !== undefined) patch.notes = input.notes.trim() || null;
        const { data, error } = await supabaseAdmin
          .from("demo_requests")
          .update(patch)
          .eq("id", input.id)
          .select("id, status, notes, \"updatedAt\"")
          .maybeSingle();
        if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Could not save the change" });
        if (!data) throw new TRPCError({ code: "NOT_FOUND" });
        return data as Pick<DemoRequestRow, "id" | "status" | "notes" | "updatedAt">;
      }),
  }),
});
