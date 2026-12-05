"use client";

import { Download, Inbox, Loader2, Mail, MessageCircle, Phone, Search } from "lucide-react";
import { useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { DEMO_STATUSES, DEMO_STATUS_LABELS, type DemoStatus } from "@/lib/demo-request";
import { trpc } from "@/lib/trpc/client";
import { cn } from "@/lib/utils";
import type { DemoRequestRow } from "@/server/routers/admin";

const STATUS_STYLES: Record<DemoStatus, string> = {
  new: "bg-primary/10 text-primary",
  contacted: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  demo_done: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  won: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  lost: "bg-muted text-muted-foreground",
};

const selectClass =
  "h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** wa.me needs digits with country code; a bare 10-digit Indian mobile gets +91. */
export function whatsappNumber(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (/^[6-9]\d{9}$/.test(digits)) return `91${digits}`;
  return digits.length >= 8 ? digits : null;
}

function csvCell(value: unknown): string {
  const s = value == null ? "" : String(value);
  // Neutralise spreadsheet formulas and quote everything.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function demoRequestsCsv(rows: DemoRequestRow[]): string {
  const header = ["Received", "Name", "Email", "Phone", "Institution", "Role", "Students", "Status", "Message", "Notes"];
  const lines = rows.map((r) =>
    [
      new Date(r.createdAt).toISOString(),
      r.name,
      r.email,
      r.phone,
      r.institution,
      r.role,
      r.student_count,
      DEMO_STATUS_LABELS[r.status] ?? r.status,
      r.message,
      r.notes,
    ]
      .map(csvCell)
      .join(","),
  );
  return [header.map(csvCell).join(","), ...lines].join("\r\n");
}

function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function DemoRequestsView() {
  const list = trpc.admin.demoRequests.list.useQuery(undefined, { refetchInterval: 60_000 });
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<DemoStatus | "all">("all");

  const rows = useMemo(() => list.data ?? [], [list.data]);
  const stats = useMemo(() => {
    const weekAgo = Date.now() - WEEK_MS;
    return {
      total: rows.length,
      new: rows.filter((r) => r.status === "new").length,
      week: rows.filter((r) => new Date(r.createdAt).getTime() >= weekAgo).length,
      won: rows.filter((r) => r.status === "won").length,
    };
  }, [rows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (status !== "all" && r.status !== status) return false;
      if (!q) return true;
      return [r.name, r.email, r.phone, r.institution, r.role, r.message, r.notes].some((v) => v?.toLowerCase().includes(q));
    });
  }, [rows, query, status]);

  const exportCsv = () => {
    const blob = new Blob(["﻿" + demoRequestsCsv(filtered)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `demo-requests-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Demo requests</h1>
          <p className="text-sm text-muted-foreground">Requests from the “Book a demo” form on the home page.</p>
        </div>
        <Button variant="outline" onClick={exportCsv} disabled={filtered.length === 0}>
          <Download className="h-4 w-4" />
          Export CSV
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="All requests" value={stats.total} />
        <Stat label="New" value={stats.new} highlight={stats.new > 0} />
        <Stat label="Last 7 days" value={stats.week} />
        <Stat label="Won" value={stats.won} />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, email, college, notes…" className="pl-9" />
        </div>
        <select value={status} onChange={(e) => setStatus(e.target.value as DemoStatus | "all")} className={selectClass} aria-label="Filter by status">
          <option value="all">All statuses</option>
          {DEMO_STATUSES.map((s) => (
            <option key={s} value={s}>{DEMO_STATUS_LABELS[s]}</option>
          ))}
        </select>
      </div>

      {list.isLoading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : list.error ? (
        <Card><CardContent className="py-12 text-center text-sm text-destructive">{list.error.message}</CardContent></Card>
      ) : filtered.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-16 text-center text-sm text-muted-foreground">
            <Inbox className="h-8 w-8" />
            {rows.length === 0 ? "No demo requests yet. They appear here as soon as someone submits the form." : "No requests match your search."}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {filtered.map((r) => (
            <RequestCard key={r.id} row={r} />
          ))}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, highlight = false }: { label: string; value: number; highlight?: boolean }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className={cn("mt-1 text-2xl font-semibold tabular-nums", highlight && "text-primary")}>{value}</p>
      </CardContent>
    </Card>
  );
}

function RequestCard({ row }: { row: DemoRequestRow }) {
  const utils = trpc.useUtils();
  const { toast } = useToast();
  const [notes, setNotes] = useState(row.notes ?? "");
  const update = trpc.admin.demoRequests.update.useMutation({
    onSuccess: (saved) => {
      utils.admin.demoRequests.list.setData(undefined, (old) =>
        old?.map((r) => (r.id === saved.id ? { ...r, ...saved } : r)),
      );
    },
    onError: (err) => toast({ title: "Not saved", description: err.message, variant: "destructive" }),
  });
  const wa = whatsappNumber(row.phone);

  return (
    <Card>
      <CardContent className="grid gap-4 p-4 md:grid-cols-[1.3fr_1fr_auto]">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium">{row.name}</p>
            <Badge variant="outline" className={cn("border-transparent font-medium", STATUS_STYLES[row.status])}>
              {DEMO_STATUS_LABELS[row.status]}
            </Badge>
          </div>
          <p className="text-sm">
            {row.institution}
            {row.role ? <span className="text-muted-foreground"> · {row.role}</span> : null}
            {row.student_count ? <span className="text-muted-foreground"> · {row.student_count} students</span> : null}
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <a href={`mailto:${row.email}`} className="inline-flex items-center gap-1 text-primary hover:underline">
              <Mail className="h-3.5 w-3.5" /> {row.email}
            </a>
            {row.phone ? (
              <a href={`tel:${row.phone.replace(/[^\d+]/g, "")}`} className="inline-flex items-center gap-1 text-primary hover:underline">
                <Phone className="h-3.5 w-3.5" /> {row.phone}
              </a>
            ) : null}
            {wa ? (
              <a href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
              </a>
            ) : null}
          </div>
          {row.message ? <p className="whitespace-pre-wrap rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">{row.message}</p> : null}
          <p className="text-xs text-muted-foreground">Received {formatWhen(row.createdAt)}</p>
        </div>
        <div className="space-y-1.5">
          <label className="text-xs text-muted-foreground" htmlFor={`notes-${row.id}`}>Notes (only you see these)</label>
          <Textarea
            id={`notes-${row.id}`}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={() => {
              if (notes.trim() !== (row.notes ?? "")) update.mutate({ id: row.id, notes });
            }}
            rows={3}
            maxLength={4000}
            placeholder="e.g. Called on Monday, demo booked for Friday"
          />
        </div>
        <div className="flex items-start gap-2 md:flex-col md:items-end">
          <select
            value={row.status}
            onChange={(e) => update.mutate({ id: row.id, status: e.target.value as DemoStatus })}
            className={selectClass}
            aria-label={`Status for ${row.name}`}
            disabled={update.isLoading}
          >
            {DEMO_STATUSES.map((s) => (
              <option key={s} value={s}>{DEMO_STATUS_LABELS[s]}</option>
            ))}
          </select>
          {update.isLoading ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : null}
        </div>
      </CardContent>
    </Card>
  );
}
