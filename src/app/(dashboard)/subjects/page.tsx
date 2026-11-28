"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BrainCircuit,
  Briefcase,
  Building2,
  Check,
  Clock,
  Code2,
  Cog,
  Cpu,
  GraduationCap,
  IndianRupee,
  Layers,
  Loader2,
  MessageSquare,
  Search,
  Sparkles,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";

import { useProject } from "@/components/project-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import {
  DEPARTMENTS,
  SUBJECTS,
  SUBJECT_LEVELS,
  buildSubjectInterview,
  type DepartmentId,
  type SubjectLevel,
} from "@/lib/subject-catalog";
import { trpc } from "@/lib/trpc/client";
import { cn } from "@/lib/utils";

const DEPARTMENT_ICONS: Record<string, LucideIcon> = {
  Code2,
  BrainCircuit,
  Cpu,
  Zap,
  Cog,
  Building2,
  Briefcase,
  IndianRupee,
  GraduationCap,
};

const MAX_SUBJECTS = 8;
const QUESTION_COUNTS = [2, 3, 4, 5, 6];

type InterviewLanguage = "en" | "hi";
const INTERVIEW_LANGUAGES: { value: InterviewLanguage; label: string }[] = [
  { value: "en", label: "English" },
  { value: "hi", label: "हिन्दी" },
];

export default function SubjectLibraryPage() {
  const router = useRouter();
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const { currentProject } = useProject();

  const [department, setDepartment] = useState<DepartmentId | "all">("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [level, setLevel] = useState<SubjectLevel>(2);
  const [perSubject, setPerSubject] = useState(4);
  const [title, setTitle] = useState("");
  const [language, setLanguage] = useState<InterviewLanguage>("en");

  const createFromSubjects = trpc.interview.createFromSubjects.useMutation({
    onSuccess: (interview) => {
      utils.interview.list.invalidate();
      router.push(`/interviews/${interview.id}/edit`);
    },
    onError: (err) => {
      toast({
        title: "Could not create the mock interview",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const visibleSubjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    return SUBJECTS.filter((s) => {
      if (department !== "all" && s.department !== department) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.topics.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [department, query]);

  const preview = useMemo(() => {
    if (selected.length === 0) return null;
    return buildSubjectInterview({
      subjectIds: selected,
      level,
      questionsPerSubject: perSubject,
      title,
    });
  }, [selected, level, perSubject, title]);

  const toggle = (id: string) => {
    setSelected((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= MAX_SUBJECTS) {
        toast({ title: `You can combine up to ${MAX_SUBJECTS} subjects in one interview.` });
        return prev;
      }
      return [...prev, id];
    });
  };

  const create = () => {
    if (selected.length === 0 || createFromSubjects.isPending) return;
    createFromSubjects.mutate({
      subjectIds: selected,
      level,
      questionsPerSubject: perSubject,
      title: title.trim() || undefined,
      projectId: currentProject?.id ?? undefined,
      language,
    });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-2">
        <p className="wx-eyebrow self-start">Subject Library</p>
        <h1 className="wx-headline text-2xl sm:text-3xl">
          Mock interviews for <span className="wx-soft">every subject you teach</span>
        </h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Pick the subjects your students are preparing for, choose a level, and WaveXcel
          builds an AI mock interview — viva, technical round or HR round — in one click.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        {/* Catalog */}
        <div className="min-w-0 space-y-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search subjects or topics — e.g. DBMS, K-map, NPV"
              className="pl-9"
              aria-label="Search subjects"
            />
          </div>

          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Departments">
            <DeptChip
              active={department === "all"}
              onClick={() => setDepartment("all")}
              icon={Layers}
              label="All departments"
            />
            {DEPARTMENTS.map((d) => (
              <DeptChip
                key={d.id}
                active={department === d.id}
                onClick={() => setDepartment(d.id)}
                icon={DEPARTMENT_ICONS[d.icon] ?? GraduationCap}
                label={d.name}
              />
            ))}
          </div>

          {visibleSubjects.length === 0 ? (
            <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
              No subject matches “{query}”.{" "}
              <Link href="/interviews/new" className="font-medium text-primary underline-offset-4 hover:underline">
                Generate a custom subject interview with AI
              </Link>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {visibleSubjects.map((s) => {
                const isSelected = selected.includes(s.id);
                const dept = DEPARTMENTS.find((d) => d.id === s.department);
                const Icon = DEPARTMENT_ICONS[dept?.icon ?? ""] ?? GraduationCap;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => toggle(s.id)}
                    aria-pressed={isSelected}
                    className={cn(
                      "group relative flex flex-col gap-2 rounded-xl border bg-card p-4 text-left transition-all",
                      "hover:border-primary/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isSelected && "border-primary ring-1 ring-primary bg-primary/5",
                    )}
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className={cn(
                          "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary",
                          isSelected && "bg-primary text-primary-foreground",
                        )}
                      >
                        {isSelected ? <Check className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-semibold leading-tight">{s.name}</h3>
                        <p className="mt-0.5 text-[11px] uppercase tracking-wide text-muted-foreground">
                          {dept?.name}
                        </p>
                      </div>
                    </div>
                    <p className="line-clamp-2 text-[13px] leading-relaxed text-muted-foreground">
                      {s.description}
                    </p>
                    <div className="mt-auto flex flex-wrap gap-1 pt-1">
                      {s.topics.slice(0, 4).map((t) => (
                        <span
                          key={t}
                          className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground"
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Builder */}
        <aside id="mock-builder" className="h-fit scroll-mt-4 space-y-5 rounded-xl border bg-card p-5 lg:sticky lg:top-4">
          <div>
            <h2 className="font-semibold">Build mock interview</h2>
            <p className="text-xs text-muted-foreground">
              {selected.length === 0
                ? "Select one or more subjects to start."
                : `${selected.length} subject${selected.length > 1 ? "s" : ""} selected`}
            </p>
          </div>

          {selected.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {selected.map((id) => {
                const s = SUBJECTS.find((x) => x.id === id);
                if (!s) return null;
                return (
                  <span
                    key={id}
                    className="inline-flex items-center gap-1 rounded-full bg-primary/10 py-1 pl-2.5 pr-1 text-xs font-medium text-primary"
                  >
                    {s.name}
                    <button
                      type="button"
                      onClick={() => toggle(id)}
                      className="rounded-full p-0.5 hover:bg-primary/20"
                      aria-label={`Remove ${s.name}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                );
              })}
            </div>
          )}

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Level</legend>
            <div className="grid gap-2">
              {SUBJECT_LEVELS.map((l) => (
                <button
                  key={l.value}
                  type="button"
                  onClick={() => setLevel(l.value)}
                  aria-pressed={level === l.value}
                  className={cn(
                    "rounded-lg border px-3 py-2 text-left transition-colors",
                    level === l.value
                      ? "border-primary bg-primary/5"
                      : "hover:border-primary/40",
                  )}
                >
                  <div className="text-sm font-medium">{l.label}</div>
                  <div className="text-[11px] text-muted-foreground">{l.hint}</div>
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Questions per subject</legend>
            <div className="flex gap-1.5">
              {QUESTION_COUNTS.map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setPerSubject(n)}
                  aria-pressed={perSubject === n}
                  className={cn(
                    "h-9 flex-1 rounded-md border text-sm font-medium transition-colors",
                    perSubject === n
                      ? "border-primary bg-primary text-primary-foreground"
                      : "hover:border-primary/40",
                  )}
                >
                  {n}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Interview language</legend>
            <div className="flex gap-1.5">
              {INTERVIEW_LANGUAGES.map((l) => (
                <button
                  key={l.value}
                  type="button"
                  onClick={() => setLanguage(l.value)}
                  aria-pressed={language === l.value}
                  className={cn(
                    "h-9 flex-1 rounded-md border text-sm font-medium transition-colors",
                    language === l.value
                      ? "border-primary bg-primary text-primary-foreground"
                      : "hover:border-primary/40",
                  )}
                >
                  {l.label}
                </button>
              ))}
            </div>
            {language === "hi" && (
              <p className="text-[11px] text-muted-foreground">
                Wave asks and follows up in Hindi, keeping technical terms in
                English. Voice interviews in Hindi need the Azure OpenAI voice
                relay.
              </p>
            )}
          </fieldset>

          <div className="space-y-2">
            <label htmlFor="mock-title" className="text-sm font-medium">
              Title <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <Input
              id="mock-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={preview?.title ?? "e.g. CSE 2026 — Campus Drive Prep"}
              maxLength={200}
            />
          </div>

          {preview && (
            <div className="flex gap-4 rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <MessageSquare className="h-3.5 w-3.5" />
                {preview.questions.length} questions
              </span>
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" />~{preview.timeLimitMinutes} min
              </span>
            </div>
          )}

          <Button
            className="w-full"
            disabled={selected.length === 0 || createFromSubjects.isPending}
            onClick={create}
          >
            {createFromSubjects.isPending ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="mr-2 h-4 w-4" />
            )}
            Create mock interview
          </Button>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            You can edit every question, add your own, and invite students by link or Excel
            import on the next screen.
          </p>
        </aside>
      </div>

      {/* Phones: the builder sits below the catalog, so keep a shortcut to it on screen. */}
      {selected.length > 0 && (
        <div className="sticky bottom-3 z-20 lg:hidden">
          <a
            href="#mock-builder"
            className="flex items-center justify-between rounded-xl bg-primary px-4 py-3 text-sm font-medium text-primary-foreground shadow-lg"
          >
            <span>
              {selected.length} subject{selected.length > 1 ? "s" : ""} selected
              {preview ? ` · ${preview.questions.length} questions` : ""}
            </span>
            <span className="inline-flex items-center gap-1">
              Configure <Sparkles className="h-4 w-4" />
            </span>
          </a>
        </div>
      )}
    </div>
  );
}

function DeptChip({
  active,
  onClick,
  icon: Icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: LucideIcon;
  label: string;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground",
      )}
    >
      <Icon className="h-3.5 w-3.5" />
      {label}
    </button>
  );
}
