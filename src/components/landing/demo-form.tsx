"use client";

import { CheckCircle2, Loader2 } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DEMO_ROLES, DEMO_STUDENT_COUNTS } from "@/lib/demo-request";

const REQUIRED: [string, string][] = [
  ["name", "Please enter your name."],
  ["email", "Please enter your email."],
  ["institution", "Please enter your college or institute."],
];

const selectClass =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function DemoForm() {
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const data = Object.fromEntries(new FormData(event.currentTarget).entries());
    const body = Object.fromEntries(Object.entries(data).filter(([, v]) => String(v).trim() !== ""));
    const missing = REQUIRED.find(([field]) => !body[field]);
    if (missing) {
      setError(missing[1]);
      document.getElementById(`demo-${missing[0]}`)?.focus();
      return;
    }
    setState("sending");
    try {
      const res = await fetch("/api/demo-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(res.status === 429 ? "Too many requests. Please try again in a few minutes." : json.error ?? "Could not send your request.");
        setState("idle");
        return;
      }
      setState("sent");
    } catch {
      setError("Could not send your request. Check your connection and try again.");
      setState("idle");
    }
  }

  if (state === "sent") {
    return (
      <div className="flex min-h-[360px] flex-col items-center justify-center gap-3 text-center" role="status">
        <CheckCircle2 className="h-10 w-10 text-primary" />
        <p className="wx-headline text-3xl">Thank you!</p>
        <p className="max-w-sm text-sm text-muted-foreground">
          We&apos;ve received your request and will get in touch to schedule your demo.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="demo-name" label="Your name" required>
          <Input id="demo-name" name="name" autoComplete="name" required maxLength={120} />
        </Field>
        <Field id="demo-email" label="Work email" required>
          <Input id="demo-email" name="email" type="email" autoComplete="email" required maxLength={200} />
        </Field>
        <Field id="demo-phone" label="Phone (optional)">
          <Input id="demo-phone" name="phone" type="tel" autoComplete="tel" maxLength={30} />
        </Field>
        <Field id="demo-institution" label="College or institute" required>
          <Input id="demo-institution" name="institution" autoComplete="organization" required maxLength={200} />
        </Field>
        <Field id="demo-role" label="Your role">
          <select id="demo-role" name="role" className={selectClass} defaultValue="">
            <option value="">Select…</option>
            {DEMO_ROLES.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
        </Field>
        <Field id="demo-students" label="Number of students">
          <select id="demo-students" name="studentCount" className={selectClass} defaultValue="">
            <option value="">Select…</option>
            {DEMO_STUDENT_COUNTS.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </Field>
      </div>
      <Field id="demo-message" label="What would you like to see? (optional)">
        <Textarea id="demo-message" name="message" rows={3} maxLength={2000} />
      </Field>
      {/* Honeypot: hidden from people, filled in by bots. */}
      <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label htmlFor="demo-website">Website</label>
        <input id="demo-website" name="website" tabIndex={-1} autoComplete="off" />
      </div>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <Button type="submit" size="lg" className="w-full" disabled={state === "sending"}>
        {state === "sending" ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        Book a demo
      </Button>
      <p className="text-center text-xs text-muted-foreground">
        We&apos;ll only use these details to contact you about WaveXcel.
      </p>
    </form>
  );
}

function Field({ id, label, required, children }: { id: string; label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>
        {label}
        {required ? <span className="text-primary"> *</span> : null}
      </Label>
      {children}
    </div>
  );
}
