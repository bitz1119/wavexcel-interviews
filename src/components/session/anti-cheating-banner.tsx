"use client";

import type { AntiCheatingViolation } from "@/hooks/use-anti-cheating";
import { useAntiCheating } from "@/hooks/use-anti-cheating";
import { useToast } from "@/hooks/use-toast";
import { trpc } from "@/lib/trpc/client";
import { AlertTriangle } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import type { ProctoringEvent } from "@/lib/proctoring/analyzer";
import { ProctoringMonitor } from "./proctoring-monitor";

/** What the student sees when AI proctoring notices something. */
const PROCTORING_WARNINGS: Record<ProctoringEvent["type"], { title: string; description: string }> = {
  multiple_faces: {
    title: "We noticed another person on camera",
    description: "Please make sure you're alone for this interview. This has been recorded.",
  },
  no_face: {
    title: "We can't see you",
    description: "Please stay in front of your camera for the rest of the interview.",
  },
  looking_away: {
    title: "You keep looking away from the screen",
    description: "Please keep your attention on the interview. Repeated looking away is recorded.",
  },
  second_voice: {
    title: "We can hear another voice",
    description: "Please make sure no one is helping you. This has been recorded.",
  },
};

interface AntiCheatingGuardProps {
  enabled: boolean;
  sessionId?: string;
}

export function AntiCheatingGuard({ enabled, sessionId }: AntiCheatingGuardProps) {
  const { toast } = useToast();
  const [warningOpen, setWarningOpen] = useState(false);
  const [departureCount, setDepartureCount] = useState(0);
  const lastDepartureTs = useRef(0);
  const lastPasteToast = useRef(0);

  const reportMutation = trpc.session.reportAntiCheatingViolation.useMutation();

  const persistViolation = useCallback(
    (violation: AntiCheatingViolation) => {
      if (!sessionId) return;
      reportMutation.mutate({
        sessionId,
        violation: {
          type: violation.type,
          timestamp: violation.timestamp,
          detail: violation.detail,
          durationMs: violation.durationMs,
        },
      });
    },
    [sessionId, reportMutation],
  );

  const recordDeparture = useCallback(() => {
    const now = Date.now();
    if (now - lastDepartureTs.current < 500) return;
    lastDepartureTs.current = now;
    setDepartureCount((prev) => prev + 1);
    setWarningOpen(true);
  }, []);

  const handleViolation = useCallback(
    (violation: AntiCheatingViolation) => {
      persistViolation(violation);

      switch (violation.type) {
        case "page_departure":
          recordDeparture();
          break;

        case "paste": {
          const now = Date.now();
          if (now - lastPasteToast.current < 3000) return;
          lastPasteToast.current = now;
          toast({
            title: ((<span className="text-red-600 dark:text-red-400">External paste blocked</span>) as unknown as string),
            description:
              "Pasting content from outside the interview is not allowed.",
          });
          break;
        }

        case "multiple_faces":
        case "no_face":
        case "looking_away":
        case "second_voice": {
          const w = PROCTORING_WARNINGS[violation.type];
          toast({
            title: ((<span className="text-red-600 dark:text-red-400">{w.title}</span>) as unknown as string),
            description: w.description,
          });
          break;
        }

        case "multi_screen":
          toast({
            title: ((<span className="text-red-600 dark:text-red-400">Additional display detected</span>) as unknown as string),
            description:
              "For the best experience, please use a single screen during this interview.",
          });
          break;
      }
    },
    [toast, recordDeparture, persistViolation],
  );

  useAntiCheating({ enabled, onViolation: handleViolation });

  const handleProctoringEvent = useCallback(
    (event: ProctoringEvent) =>
      handleViolation({
        type: event.type,
        timestamp: event.timestamp,
        detail: event.detail,
        durationMs: event.durationMs,
      }),
    [handleViolation],
  );
  const handleProctoringUnavailable = useCallback(
    (reason: string) =>
      persistViolation({ type: "proctoring_unavailable", timestamp: Date.now(), detail: reason }),
    [persistViolation],
  );

  const monitor = (
    <ProctoringMonitor
      enabled={enabled && !!sessionId}
      onEvent={handleProctoringEvent}
      onUnavailable={handleProctoringUnavailable}
    />
  );

  if (!enabled) return null;
  if (!warningOpen) return monitor;

  return (
    <>
    {monitor}
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="mx-4 w-full max-w-md rounded-xl border border-red-200 bg-white p-6 shadow-2xl dark:border-red-900 dark:bg-gray-900">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-red-100 dark:bg-red-950/50">
            <AlertTriangle className="h-7 w-7 text-red-600 dark:text-red-400" />
          </div>

          <h2 className="mt-4 text-lg font-semibold text-gray-900 dark:text-gray-100">
            Page departure detected
          </h2>

          <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
            You have left the interview page{" "}
            <span className="font-semibold text-red-600 dark:text-red-400">
              {departureCount} {departureCount === 1 ? "time" : "times"}
            </span>
            . All departures are recorded and may be reviewed. Excessive
            departures could affect the evaluation of your session.
          </p>

          {departureCount >= 3 && (
            <div className="mt-3 w-full rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:bg-red-950/30 dark:text-red-300">
              Warning: You have reached the maximum number of allowed
              departures. Further departures will be flagged for review.
            </div>
          )}

          <button
            onClick={() => setWarningOpen(false)}
            className="mt-5 w-full rounded-lg bg-red-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2 dark:bg-red-700 dark:hover:bg-red-600"
          >
            I understand, continue interview
          </button>
        </div>
      </div>
    </div>
    </>
  );
}
