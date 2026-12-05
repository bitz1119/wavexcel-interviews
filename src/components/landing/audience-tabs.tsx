"use client";

import { Check } from "lucide-react";
import { useState } from "react";

import { cn } from "@/lib/utils";

const AUDIENCES = [
  {
    id: "tpo",
    label: "Placement officers",
    title: "Run mock drives before the real ones.",
    body: "Send one link to a whole batch, or import students from Excel. Every student gets a voice or chat interview, and you see who is ready and who needs help.",
    points: ["Campus-wide mock interview drives", "Scores and reports for every student", "Export results to Excel"],
  },
  {
    id: "faculty",
    label: "Faculty",
    title: "Viva practice for every subject you teach.",
    body: "Pick subjects from the library, choose a level and edit the questions. Students practise as often as they like; you review transcripts, recordings and scorecards.",
    points: ["Ready-made subject interviews", "Edit or add your own questions", "Choose what students can see"],
  },
  {
    id: "students",
    label: "Students",
    title: "Practise until it feels easy.",
    body: "Students take invited interviews, practise with an AI coach that gives feedback on every answer, and follow their progress in their own portal.",
    points: ["Student portal with progress chart", "Practice mode with an AI coach", "English or Hindi"],
  },
  {
    id: "institutes",
    label: "Training institutes",
    title: "Mock interviews alongside your courses.",
    body: "Add interview practice to your programmes for every batch, with separate projects for each course and a developer API to connect your own systems.",
    points: ["Projects for each course or batch", "Developer API", "Team roles for your trainers"],
  },
] as const;

export function AudienceTabs() {
  const [active, setActive] = useState<(typeof AUDIENCES)[number]["id"]>("tpo");
  const current = AUDIENCES.find((a) => a.id === active) ?? AUDIENCES[0];

  return (
    <div className="mt-12 grid gap-10 lg:grid-cols-[1fr_1.4fr]">
      <div role="tablist" aria-label="Who WaveXcel is for" className="flex flex-col">
        {AUDIENCES.map((a, i) => (
          <button
            key={a.id}
            id={`audience-tab-${a.id}`}
            role="tab"
            type="button"
            aria-selected={a.id === active}
            aria-controls="audience-panel"
            onClick={() => setActive(a.id)}
            className={cn(
              "flex items-baseline gap-4 border-b py-4 text-left transition-colors",
              a.id === active ? "border-foreground text-foreground" : "border-border text-muted-foreground hover:text-foreground",
            )}
          >
            <span className="text-xs tabular-nums">{String(i + 1).padStart(2, "0")}</span>
            <span className="font-display text-2xl sm:text-3xl">{a.label}</span>
          </button>
        ))}
      </div>
      <div
        id="audience-panel"
        role="tabpanel"
        aria-labelledby={`audience-tab-${current.id}`}
        className="rounded-2xl border bg-card p-6 shadow-sm sm:p-8"
      >
        <h3 className="wx-headline text-3xl">{current.title}</h3>
        <p className="mt-4 leading-relaxed text-muted-foreground">{current.body}</p>
        <ul className="mt-6 space-y-3 text-sm">
          {current.points.map((p) => (
            <li key={p} className="flex items-center gap-2">
              <Check className="h-4 w-4 text-primary" />
              {p}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
