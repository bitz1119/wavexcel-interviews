import {
  ArrowRight,
  BookOpen,
  Building2,
  Check,
  Code2,
  FileBarChart2,
  GraduationCap,
  Languages,
  Lock,
  Menu,
  MessageSquare,
  Mic,
  PenLine,
  Play,
  ScanFace,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";

import { AudienceTabs } from "@/components/landing/audience-tabs";
import { DemoForm } from "@/components/landing/demo-form";
import { AuralLogo, WaveXcelWordmark } from "@/components/ui/aural-logo";
import { Button } from "@/components/ui/button";

const NAV = [
  { href: "#top", label: "Home" },
  { href: "#features", label: "Features" },
  { href: "#pricing", label: "Pricing" },
  { href: "#faq", label: "FAQ" },
];

export function LandingPage() {
  return (
    <div id="top" className="min-h-screen scroll-smooth bg-background text-foreground">
      <SiteHeader />
      <main>
        <Hero />
        <Features />
        <AudienceSection />
        <TrustSection />
        <Pricing />
        <BookDemo />
        <Faq />
        <FinalCta />
      </main>
      <SiteFooter />
    </div>
  );
}

/* ── Header ─────────────────────────────────────────────────────── */

function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-border/70 bg-background/85 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2" aria-label="WaveXcel home">
          <AuralLogo size={30} />
          <WaveXcelWordmark />
        </Link>
        <nav className="hidden items-center gap-7 text-sm text-muted-foreground md:flex" aria-label="Main">
          {NAV.map((item) => (
            <a key={item.href} href={item.href} className="transition-colors hover:text-foreground">
              {item.label}
            </a>
          ))}
          <a href="#demo" className="font-medium text-primary transition-colors hover:text-primary/80">
            Book a demo
          </a>
        </nav>
        <div className="flex items-center gap-2">
          <Button asChild variant="ghost" size="sm">
            <Link href="/login">Log in</Link>
          </Button>
          <Button asChild size="sm" className="hidden sm:inline-flex">
            <Link href="/register">Get started</Link>
          </Button>
          <MobileMenu />
        </div>
      </div>
    </header>
  );
}

/** Phone menu: a native <details> dropdown, so it needs no client JavaScript. */
function MobileMenu() {
  return (
    <details className="group relative md:hidden">
      <summary
        className="flex h-9 w-9 cursor-pointer list-none items-center justify-center rounded-md border [&::-webkit-details-marker]:hidden"
        aria-label="Menu"
      >
        <Menu className="h-4 w-4 group-open:hidden" />
        <X className="hidden h-4 w-4 group-open:block" />
      </summary>
      <nav
        aria-label="Mobile"
        className="absolute right-0 top-11 w-56 rounded-xl border bg-card p-2 text-sm shadow-lg"
      >
        {NAV.map((item) => (
          <a key={item.href} href={item.href} className="block rounded-md px-3 py-2 hover:bg-muted">
            {item.label}
          </a>
        ))}
        <a href="#demo" className="block rounded-md px-3 py-2 font-medium text-primary hover:bg-muted">
          Book a demo
        </a>
        <div className="my-1 border-t" />
        <Link href="/login" className="block rounded-md px-3 py-2 hover:bg-muted">
          Log in
        </Link>
        <Link href="/register" className="block rounded-md px-3 py-2 hover:bg-muted">
          Get started
        </Link>
      </nav>
    </details>
  );
}

/* ── Hero ───────────────────────────────────────────────────────── */

function Hero() {
  return (
    <section className="relative overflow-hidden">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[520px] bg-[radial-gradient(60rem_28rem_at_70%_-10%,hsl(var(--primary)/0.10),transparent_70%)]"
      />
      <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-4 py-16 sm:px-6 md:py-24 lg:grid-cols-[1.05fr_1fr]">
        <div className="space-y-7">
          <a
            href="#features"
            className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-background py-1 pl-1 pr-3 text-xs text-muted-foreground shadow-sm"
          >
            <span className="rounded-full bg-secondary px-2 py-0.5 font-medium text-primary">New</span>
            Hindi interviews and live coding
            <ArrowRight className="h-3 w-3" />
          </a>
          <h1 className="wx-headline text-5xl sm:text-6xl">
            AI mock interviews for every student,{" "}
            <span className="wx-soft">in every subject</span>
          </h1>
          <p className="max-w-xl text-lg leading-relaxed text-muted-foreground">
            WaveXcel runs subject vivas, technical rounds and HR rounds with an AI interviewer that
            listens and asks follow-up questions, by voice or chat, in English or Hindi. Every
            student gets a scorecard; your placement cell gets one dashboard.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button asChild size="lg">
              <a href="#demo">
                Book a demo
                <ArrowRight className="h-4 w-4" />
              </a>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/register">Get started</Link>
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            Student?{" "}
            <Link href="/register/student" className="font-medium text-primary hover:underline">
              Create a student account
            </Link>{" "}
            · Already registered?{" "}
            <Link href="/login" className="font-medium text-primary hover:underline">
              Log in
            </Link>
          </p>
        </div>
        <HeroVisual />
      </div>
    </section>
  );
}

function HeroVisual() {
  return (
    <div className="relative mx-auto w-full max-w-md lg:max-w-none" aria-hidden>
      <div className="space-y-3">
        <MiniCard label="Subject Library" step="01">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="font-medium">Data Structures &amp; Algorithms</p>
              <p className="text-xs text-muted-foreground">Placement-ready · 4 questions · ~20 min</p>
            </div>
            <span className="rounded-full bg-secondary px-2.5 py-1 text-xs font-medium text-primary">
              Voice
            </span>
          </div>
        </MiniCard>
        <Connector />
        <MiniCard label="AI interview" step="02">
          <div className="space-y-2.5 text-sm">
            <p className="rounded-lg bg-muted px-3 py-2">
              How would you detect a cycle in a linked list?
            </p>
            <div className="flex items-center gap-2 rounded-lg border border-primary/20 px-3 py-2">
              <Mic className="h-3.5 w-3.5 text-primary" />
              <span className="text-xs text-muted-foreground">Student speaking</span>
              <span className="ml-auto flex items-end gap-0.5">
                {[6, 12, 8, 14, 10, 5, 11].map((h, i) => (
                  <span key={i} className="w-1 rounded-full bg-primary/70" style={{ height: h }} />
                ))}
              </span>
            </div>
          </div>
        </MiniCard>
        <Connector />
        <MiniCard label="Scorecard" step="03">
          <div className="flex items-center gap-4">
            <p className="font-display text-4xl leading-none">
              7.8<span className="text-base text-muted-foreground">/10</span>
            </p>
            <div className="flex-1 space-y-1.5">
              {[
                ["Problem solving", 80],
                ["Complexity analysis", 70],
                ["Communication", 85],
              ].map(([name, pct]) => (
                <div key={name as string} className="space-y-0.5">
                  <p className="text-[11px] text-muted-foreground">{name}</p>
                  <div className="h-1.5 rounded-full bg-muted">
                    <div className="h-1.5 rounded-full bg-primary" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </MiniCard>
      </div>
      <p className="mt-3 text-right text-[11px] text-muted-foreground">Illustrative</p>
    </div>
  );
}

function MiniCard({ label, step, children }: { label: string; step: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border bg-card p-4 shadow-[0_8px_30px_-12px_hsl(var(--primary)/0.25)]">
      <div className="mb-3 flex items-center justify-between text-[11px] uppercase tracking-wider text-muted-foreground">
        <span>{label}</span>
        <span>{step}</span>
      </div>
      {children}
    </div>
  );
}

function Connector() {
  return <div className="mx-auto h-4 w-px bg-primary/30" />;
}

/* ── Features ───────────────────────────────────────────────────── */

function Features() {
  return (
    <section id="features" className="scroll-mt-20 border-t">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <SectionHeading eyebrow="What WaveXcel does" title="From subject to scorecard" />
        <div className="mt-16 space-y-24">
          <FeatureRow
            index="01"
            tag="Subject Library"
            title="Pick a subject. Get a mock interview."
            body="Ready-made interviews for CSE, IT, ECE, EEE, Mechanical, Civil, Commerce, Management, Data & AI and placement rounds, at three levels: Foundation, Placement-ready and Advanced. Edit any question, add your own, then share a link or import students from Excel."
            points={["Three difficulty levels", "Viva, technical and HR rounds", "Invite by link or Excel"]}
            visual={<SubjectVisual />}
          />
          <FeatureRow
            index="02"
            tag="AI interviewer"
            title="Interviews that listen and follow up."
            body="Students answer by voice or chat. The AI interviewer waits for them to finish, asks follow-up questions that test real understanding, and moves through your questions like a fair campus interviewer, in English or Hindi."
            points={["Voice, chat or video", "Follow-up questions", "English and हिन्दी"]}
            visual={<InterviewVisual />}
            reverse
          />
          <FeatureRow
            index="03"
            tag="Live coding"
            title="Code, run and submit inside the interview."
            body="Coding questions open an editor with starter code. Students run their code on sample tests and submit against hidden ones, in Python, Java, C++, JavaScript and more. A whiteboard is there for diagrams."
            points={["Sample and hidden tests", "8 programming languages", "Whiteboard for diagrams"]}
            visual={<CodeVisual />}
          />
          <FeatureRow
            index="04"
            tag="Scorecards"
            title="A scorecard for every answer."
            body="After each interview the AI scores every question out of 10 with feedback, rates the subject's criteria, notes tone and confidence, and flags answers that sound read aloud. Download any report as a PDF."
            points={["Per-question scores", "Criteria and tone", "PDF reports"]}
            visual={<ReportVisual />}
            reverse
          />
        </div>
      </div>
    </section>
  );
}

function SectionHeading({ eyebrow, title, center = true }: { eyebrow: string; title: string; center?: boolean }) {
  return (
    <div className={center ? "mx-auto max-w-2xl space-y-3 text-center" : "space-y-3"}>
      <p className="text-xs font-medium uppercase tracking-[0.18em] text-primary">{eyebrow}</p>
      <h2 className="wx-headline text-4xl sm:text-5xl">{title}</h2>
    </div>
  );
}

function FeatureRow({
  index,
  tag,
  title,
  body,
  points,
  visual,
  reverse = false,
}: {
  index: string;
  tag: string;
  title: string;
  body: string;
  points: string[];
  visual: React.ReactNode;
  reverse?: boolean;
}) {
  return (
    <div className="grid items-center gap-10 lg:grid-cols-2">
      <div className={reverse ? "space-y-5 lg:order-2" : "space-y-5"}>
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
          {index} / {tag}
        </p>
        <h3 className="wx-headline text-3xl sm:text-4xl">{title}</h3>
        <p className="leading-relaxed text-muted-foreground">{body}</p>
        <ul className="space-y-2 text-sm">
          {points.map((p) => (
            <li key={p} className="flex items-center gap-2">
              <Check className="h-4 w-4 text-primary" />
              {p}
            </li>
          ))}
        </ul>
      </div>
      <div className={reverse ? "lg:order-1" : undefined} aria-hidden>
        {visual}
      </div>
    </div>
  );
}

function Panel({ children, dark = false }: { children: React.ReactNode; dark?: boolean }) {
  return (
    <div
      className={
        dark
          ? "rounded-2xl border border-[#34394a] bg-[#141724] p-5 text-slate-100 shadow-xl"
          : "rounded-2xl border bg-secondary/60 p-5 shadow-sm"
      }
    >
      {children}
    </div>
  );
}

function SubjectVisual() {
  const subjects = ["DSA", "DBMS", "Operating Systems", "Networks", "OOP", "Digital Electronics", "Thermodynamics", "Marketing", "HR round", "Project round"];
  return (
    <Panel>
      <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Choose subjects</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {subjects.map((s, i) => (
          <span
            key={s}
            className={
              i < 2
                ? "rounded-full bg-primary px-3 py-1 text-xs font-medium text-primary-foreground"
                : "rounded-full border bg-background px-3 py-1 text-xs"
            }
          >
            {s}
          </span>
        ))}
      </div>
      <p className="mt-5 text-xs font-medium uppercase tracking-wider text-muted-foreground">Level</p>
      <div className="mt-2 grid grid-cols-3 gap-2 text-center text-xs">
        {["Foundation", "Placement-ready", "Advanced"].map((l, i) => (
          <span key={l} className={i === 1 ? "rounded-lg border-2 border-primary bg-background py-2 font-medium" : "rounded-lg border bg-background py-2 text-muted-foreground"}>
            {l}
          </span>
        ))}
      </div>
      <div className="mt-5 flex items-center justify-between rounded-lg bg-background px-3 py-2 text-sm">
        <span>8 questions · ~30 min</span>
        <span className="inline-flex items-center gap-1 font-medium text-primary">
          <Sparkles className="h-3.5 w-3.5" /> Create
        </span>
      </div>
    </Panel>
  );
}

function InterviewVisual() {
  return (
    <Panel dark>
      <div className="flex items-center justify-between border-b border-[#34394a] pb-3 text-xs">
        <span className="font-medium">DBMS · Placement-ready</span>
        <span className="inline-flex items-center gap-1.5 text-slate-400">
          <span className="h-1.5 w-1.5 rounded-full bg-rose-400" /> Voice interview
        </span>
      </div>
      <div className="mt-4 space-y-3 text-sm">
        <div className="max-w-[85%] rounded-xl bg-[#1f2333] px-3 py-2">
          <p className="mb-0.5 text-[11px] text-violet-300">Interviewer</p>
          Why would you normalise a table to third normal form?
        </div>
        <div className="ml-auto max-w-[85%] rounded-xl bg-violet-600 px-3 py-2">
          <p className="mb-0.5 text-[11px] text-violet-100">Student</p>
          To remove transitive dependencies, so updates don&apos;t create anomalies…
        </div>
        <div className="max-w-[85%] rounded-xl bg-[#1f2333] px-3 py-2">
          <p className="mb-0.5 text-[11px] text-violet-300">Interviewer · follow-up</p>
          Good. When might you denormalise on purpose?
        </div>
      </div>
      <div className="mt-5 flex justify-center gap-2">
        {[Mic, MessageSquare, PenLine, Code2].map((Icon, i) => (
          <span key={i} className={i === 0 ? "rounded-full bg-violet-600 p-2.5" : "rounded-full bg-[#1f2333] p-2.5 text-slate-300"}>
            <Icon className="h-4 w-4" />
          </span>
        ))}
      </div>
    </Panel>
  );
}

function CodeVisual() {
  return (
    <Panel dark>
      <div className="flex items-center justify-between text-xs text-slate-400">
        <span className="rounded-md bg-[#1f2333] px-2 py-1 text-slate-200">solution.py</span>
        <span>Python 3</span>
      </div>
      <pre className="mt-3 overflow-x-auto rounded-lg bg-[#0f111a] p-4 font-mono text-[12.5px] leading-6">
        <code>
          <span className="text-violet-300">def</span> <span className="text-sky-300">two_sum</span>(nums, target):{"\n"}
          {"    "}seen = {"{}"}{"\n"}
          {"    "}<span className="text-violet-300">for</span> i, v <span className="text-violet-300">in</span> enumerate(nums):{"\n"}
          {"        "}<span className="text-violet-300">if</span> target - v <span className="text-violet-300">in</span> seen:{"\n"}
          {"            "}<span className="text-violet-300">return</span> [seen[target - v], i]{"\n"}
          {"        "}seen[v] = i
        </code>
      </pre>
      <div className="mt-4 flex items-center justify-between text-xs">
        <span className="text-emerald-300">✓ 6 / 6 tests passed</span>
        <span className="flex gap-2">
          <span className="inline-flex items-center gap-1 rounded-md border border-[#34394a] px-2.5 py-1 text-slate-300">
            <Play className="h-3 w-3" /> Run
          </span>
          <span className="rounded-md bg-violet-600 px-2.5 py-1">Submit</span>
        </span>
      </div>
    </Panel>
  );
}

function ReportVisual() {
  return (
    <Panel>
      <div className="rounded-xl border bg-background p-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="font-medium">Interview report</p>
            <p className="text-xs text-muted-foreground">Operating Systems · Foundation</p>
          </div>
          <p className="font-display text-3xl leading-none">
            8.2<span className="text-sm text-muted-foreground">/10</span>
          </p>
        </div>
        <div className="mt-4 space-y-2.5">
          {[
            ["Q1 · Process vs thread", 9],
            ["Q2 · Deadlock conditions", 8],
            ["Q3 · Paging", 7],
          ].map(([q, s]) => (
            <div key={q as string} className="flex items-center justify-between gap-3 text-sm">
              <span className="truncate text-muted-foreground">{q}</span>
              <span className="rounded-md bg-secondary px-2 py-0.5 text-xs font-medium text-primary">{s}/10</span>
            </div>
          ))}
        </div>
        <p className="mt-4 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
          Strong on concepts; give a concrete example when explaining paging.
        </p>
      </div>
    </Panel>
  );
}

/* ── Audiences ──────────────────────────────────────────────────── */

function AudienceSection() {
  return (
    <section id="for-you" className="scroll-mt-20 bg-secondary/50">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <SectionHeading eyebrow="WaveXcel for your campus" title="Built for the way you teach" center={false} />
        <AudienceTabs />
      </div>
    </section>
  );
}

/* ── Trust ──────────────────────────────────────────────────────── */

function TrustSection() {
  const items = [
    { icon: ScanFace, title: "On-device AI proctoring", body: "Camera checks run in the student's browser, with read-aloud detection and screenshots for review." },
    { icon: Lock, title: "Hidden tests stay hidden", body: "Coding test cases are checked on the server and never sent to the student's browser." },
    { icon: GraduationCap, title: "You decide what students see", body: "Students see their AI report only when faculty turn it on for an interview." },
    { icon: Users, title: "Team roles", body: "Invite faculty and placement officers to your institute with separate projects and access." },
  ];
  return (
    <section className="border-t">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <SectionHeading eyebrow="Fair and in your control" title="Built for honest practice" />
        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {items.map(({ icon: Icon, title, body }) => (
            <div key={title} className="rounded-2xl border bg-card p-5">
              <span className="inline-flex rounded-lg bg-secondary p-2 text-primary">
                <Icon className="h-5 w-5" />
              </span>
              <p className="mt-4 font-medium">{title}</p>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ── Pricing ────────────────────────────────────────────────────── */

const PLANS = [
  {
    name: "Pilot",
    icon: BookOpen,
    for: "Try WaveXcel with one department or batch.",
    features: ["Subject Library interviews", "Voice and chat interviews", "AI scorecards and PDF reports", "Student portal"],
  },
  {
    name: "College",
    icon: Building2,
    for: "For a whole college and its placement cell.",
    features: ["Everything in Pilot", "All departments and subjects", "Live coding with Run and Submit", "Hindi interviews", "Excel import and bulk invites"],
    highlight: true,
  },
  {
    name: "University & groups",
    icon: ShieldCheck,
    for: "For universities, groups of colleges and training institutes.",
    features: ["Everything in College", "Multiple institutes and projects", "Team roles for faculty and TPOs", "Developer API"],
  },
];

function Pricing() {
  return (
    <section id="pricing" className="scroll-mt-20 border-t bg-muted/40">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <SectionHeading eyebrow="Pricing" title="Plans for every campus" />
        <p className="mx-auto mt-4 max-w-xl text-center text-muted-foreground">
          Pricing depends on how many students you prepare. Book a demo and we&apos;ll suggest the right
          plan for your institute.
        </p>
        <div className="mt-12 grid gap-5 lg:grid-cols-3">
          {PLANS.map((plan) => (
            <div
              key={plan.name}
              className={
                plan.highlight
                  ? "relative flex flex-col rounded-2xl border-2 border-primary bg-card p-6 shadow-lg"
                  : "flex flex-col rounded-2xl border bg-card p-6"
              }
            >
              {plan.highlight ? (
                <span className="absolute -top-3 left-6 rounded-full bg-primary px-3 py-0.5 text-xs font-medium text-primary-foreground">
                  Recommended
                </span>
              ) : null}
              <plan.icon className="h-5 w-5 text-primary" />
              <p className="mt-4 text-lg font-semibold">{plan.name}</p>
              <p className="mt-1 text-sm text-muted-foreground">{plan.for}</p>
              <p className="wx-headline mt-6 text-3xl">Contact us</p>
              <ul className="mt-6 flex-1 space-y-2.5 text-sm">
                {plan.features.map((f) => (
                  <li key={f} className="flex items-start gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    {f}
                  </li>
                ))}
              </ul>
              <Button asChild className="mt-8" variant={plan.highlight ? "default" : "outline"}>
                <a href="#demo">Book a demo</a>
              </Button>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ── Book a demo ────────────────────────────────────────────────── */

function BookDemo() {
  return (
    <section id="demo" className="scroll-mt-20 border-t">
      <div className="mx-auto grid max-w-6xl gap-12 px-4 py-20 sm:px-6 lg:grid-cols-[1fr_1.1fr]">
        <div className="space-y-5">
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-primary">Book a demo</p>
          <h2 className="wx-headline text-4xl sm:text-5xl">
            See WaveXcel on <span className="wx-soft">a subject you teach</span>
          </h2>
          <p className="leading-relaxed text-muted-foreground">
            Tell us about your institute. We&apos;ll show you a live mock interview, a student scorecard and
            the placement dashboard, and suggest a plan.
          </p>
          <ul className="space-y-3 text-sm">
            {[
              [Languages, "Interviews in English or Hindi"],
              [Code2, "Live coding questions with Run and Submit"],
              [FileBarChart2, "Scorecards and PDF reports for every student"],
            ].map(([Icon, text]) => {
              const I = Icon as typeof Mic;
              return (
                <li key={text as string} className="flex items-center gap-3">
                  <span className="rounded-lg bg-secondary p-2 text-primary">
                    <I className="h-4 w-4" />
                  </span>
                  {text as string}
                </li>
              );
            })}
          </ul>
        </div>
        <div className="rounded-2xl border bg-card p-6 shadow-sm sm:p-8">
          <DemoForm />
        </div>
      </div>
    </section>
  );
}

/* ── FAQ ────────────────────────────────────────────────────────── */

const FAQS = [
  {
    q: "Which subjects are included?",
    a: "Ready-made interviews cover CSE and IT, ECE, EEE, Mechanical, Civil, Commerce, Management, Data & AI, and placement rounds such as HR, behavioural and project rounds, each at Foundation, Placement-ready and Advanced level. You can edit any question, add your own, or generate an interview from a job description.",
  },
  {
    q: "Do students need to install anything?",
    a: "No. Interviews run in the browser on a laptop or phone. Voice interviews need a microphone, and video or proctored interviews need a camera.",
  },
  {
    q: "Which languages are supported?",
    a: "Interviews, feedback and reports can be in English or Hindi. The app itself is available in English, Hindi and Chinese.",
  },
  {
    q: "How is an answer scored?",
    a: "After the interview the AI scores each question out of 10 with feedback, rates the subject's criteria (for example problem solving or conceptual clarity), and notes tone and confidence. Coding answers also use the test results.",
  },
  {
    q: "Can students see their own reports?",
    a: "Yes, in the student portal, for interviews where faculty turn on “Show the AI report to the student”. Students also see their invited interviews and their progress over time.",
  },
  {
    q: "Which programming languages work in coding questions?",
    a: "Python, Java, C++, C, JavaScript, TypeScript, Go and Rust.",
  },
];

function Faq() {
  return (
    <section id="faq" className="scroll-mt-20 border-t">
      <div className="mx-auto max-w-3xl px-4 py-20 sm:px-6">
        <SectionHeading eyebrow="FAQ" title="Frequently asked questions" />
        <div className="mt-10 divide-y rounded-2xl border bg-card">
          {FAQS.map(({ q, a }) => (
            <details key={q} className="group px-5 py-4">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium">
                {q}
                <span className="text-xl leading-none text-primary transition-transform group-open:rotate-45">+</span>
              </summary>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ── Final CTA ──────────────────────────────────────────────────── */

function FinalCta() {
  return (
    <section className="px-4 pb-20 sm:px-6">
      <div className="relative mx-auto max-w-6xl overflow-hidden rounded-3xl bg-[#141724] px-6 py-14 text-slate-100 sm:px-12">
        <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-violet-600/30 blur-3xl" />
        <div className="relative max-w-2xl space-y-5">
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-violet-300">Get started</p>
          <h2 className="font-display text-4xl leading-tight sm:text-5xl">
            Give every student a practice interview <em className="text-violet-300">before the real one.</em>
          </h2>
          <p className="text-slate-300">
            Create a mock interview from the Subject Library in under a minute and share the link with your students.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Button asChild size="lg" className="bg-white text-[#141724] hover:bg-white/90">
              <a href="#demo">Book a demo</a>
            </Button>
            <Button asChild size="lg" variant="outline" className="border-white/30 bg-transparent text-white hover:bg-white/10">
              <Link href="/login">Log in</Link>
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ── Footer ─────────────────────────────────────────────────────── */

function SiteFooter() {
  return (
    <footer className="border-t">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 md:grid-cols-[1.5fr_1fr_1fr_1fr]">
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <AuralLogo size={26} />
            <WaveXcelWordmark />
          </div>
          <p className="max-w-xs text-sm text-muted-foreground">
            AI mock interviews for colleges and their students, in every subject.
          </p>
        </div>
        <FooterColumn
          title="Product"
          links={[
            ["Features", "#features"],
            ["Pricing", "#pricing"],
            ["FAQ", "#faq"],
          ]}
        />
        <FooterColumn
          title="Get started"
          links={[
            ["Book a demo", "#demo"],
            ["Faculty sign-up", "/register"],
            ["Student sign-up", "/register/student"],
            ["Log in", "/login"],
          ]}
        />
        <FooterColumn title="Resources" links={[["Documentation", "/docs"]]} />
      </div>
      <div className="border-t py-6 text-center text-xs text-muted-foreground">
        © {new Date().getFullYear()} WaveXcel. All rights reserved.
      </div>
    </footer>
  );
}

function FooterColumn({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div>
      <p className="text-sm font-medium">{title}</p>
      <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
        {links.map(([label, href]) => (
          <li key={label}>
            {href.startsWith("#") ? (
              <a href={href} className="hover:text-foreground">{label}</a>
            ) : (
              <Link href={href} className="hover:text-foreground">{label}</Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
