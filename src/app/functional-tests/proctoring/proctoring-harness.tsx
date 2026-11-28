"use client";

import { useEffect, useState } from "react";

import { ProctoringMonitor } from "@/components/session/proctoring-monitor";
import type { ProctoringEvent } from "@/lib/proctoring/analyzer";

/**
 * ?source=blank feeds an empty synthetic camera (no face → "no_face" after ~5s),
 * which exercises model loading and the detection loop without a webcam.
 * Without it, the real camera is used — handy for trying the detector live.
 */
export function ProctoringHarness() {
  const [stream, setStream] = useState<MediaStream | null | undefined>(undefined);
  const [events, setEvents] = useState<ProctoringEvent[]>([]);
  const [unavailable, setUnavailable] = useState<string | null>(null);

  useEffect(() => {
    const blank = new URLSearchParams(window.location.search).get("source") === "blank";
    if (!blank) {
      setStream(null);
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 480;
    const ctx = canvas.getContext("2d")!;
    let frame = 0;
    const draw = setInterval(() => {
      ctx.fillStyle = frame++ % 2 ? "#20243a" : "#1f2339";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }, 100);
    setStream(canvas.captureStream(10));
    return () => clearInterval(draw);
  }, []);

  if (stream === undefined) return null;

  return (
    <main className="mx-auto max-w-xl space-y-4 p-6">
      <h1 className="text-xl font-semibold">AI proctoring harness</h1>
      <p className="text-sm text-muted-foreground">
        Try: two people in frame, look away for 5s, or have someone speak while you stay silent.
      </p>
      <ProctoringMonitor
        enabled
        streamOverride={stream ?? undefined}
        onEvent={(e) => setEvents((prev) => [...prev, e])}
        onUnavailable={setUnavailable}
      />
      {unavailable && <p data-testid="proctoring-unavailable">{unavailable}</p>}
      <ul data-testid="proctoring-events" className="space-y-1 text-sm">
        {events.map((e, i) => (
          <li key={i} data-type={e.type}>
            {new Date(e.timestamp).toLocaleTimeString()} — {e.type} ({Math.round(e.durationMs / 100) / 10}s): {e.detail}
          </li>
        ))}
      </ul>
    </main>
  );
}
