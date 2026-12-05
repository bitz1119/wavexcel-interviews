import { z } from "zod";

export const DEMO_ROLES = ["Placement officer (TPO)", "Faculty", "Principal / management", "Training institute", "Other"] as const;
export const DEMO_STUDENT_COUNTS = ["Under 200", "200–1,000", "1,000–5,000", "Over 5,000"] as const;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));

/** Body of POST /api/demo-request. `website` is a honeypot that must stay empty. */
export const demoRequestSchema = z.object({
  name: z.string({ error: "Please enter your name" }).trim().min(2, "Please enter your name").max(120),
  email: z
    .string({ error: "Please enter your email" })
    .trim()
    .toLowerCase()
    .pipe(z.email("Please enter a valid email").max(200)),
  phone: optionalText(30).refine((v) => !v || /^[+()\-\s\d]{6,30}$/.test(v), "Please enter a valid phone number"),
  institution: z
    .string({ error: "Please enter your college or institute" })
    .trim()
    .min(2, "Please enter your college or institute")
    .max(200),
  role: z.enum(DEMO_ROLES).optional(),
  studentCount: z.enum(DEMO_STUDENT_COUNTS).optional(),
  message: optionalText(2000),
  website: z.string().max(0).optional(),
});

export type DemoRequest = z.infer<typeof demoRequestSchema>;

export const DEMO_STATUSES = ["new", "contacted", "demo_done", "won", "lost"] as const;
export type DemoStatus = (typeof DEMO_STATUSES)[number];
export const DEMO_STATUS_LABELS: Record<DemoStatus, string> = {
  new: "New",
  contacted: "Contacted",
  demo_done: "Demo done",
  won: "Won",
  lost: "Lost",
};
