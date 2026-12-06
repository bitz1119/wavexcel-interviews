"use client";

import { Mic, Sparkles, Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

/** Who the waveform is showing: the AI talking, the student's mic, the AI preparing a reply, or nobody. */
export type VoiceWaveMode = "ai" | "user" | "thinking" | "idle";

/** Speech energy sits roughly between 120 Hz and 4 kHz; bins outside that just add flicker. */
const SPEECH_LOW_HZ = 120;
const SPEECH_HIGH_HZ = 4000;
const BAR_WIDTH = 3;
const MIN_BAR_PX = 3;
/** Average band level above which the mic counts as "you're speaking". */
export const USER_ACTIVE_THRESHOLD = 0.07;

/**
 * Turns an analyser's frequency bytes into `half` band levels (0..1), lowest band first.
 * Bands are spaced logarithmically so voices fill the whole width instead of the first few bars.
 */
export function speechBands(freq: Uint8Array, sampleRate: number, fftSize: number, half: number): number[] {
  const binHz = sampleRate / fftSize;
  const lo = Math.max(1, Math.floor(SPEECH_LOW_HZ / binHz));
  const hi = Math.min(freq.length - 1, Math.ceil(SPEECH_HIGH_HZ / binHz));
  const bands: number[] = [];
  for (let k = 0; k < half; k++) {
    const a = Math.floor(lo * Math.pow(hi / lo, k / half));
    const b = Math.max(a + 1, Math.floor(lo * Math.pow(hi / lo, (k + 1) / half)));
    let sum = 0;
    for (let i = a; i < b && i < freq.length; i++) sum += freq[i] ?? 0;
    const avg = sum / Math.max(1, Math.min(b, freq.length) - a) / 255;
    // Drop the noise floor, then lift quiet speech so normal voices fill the space.
    const v = Math.min(1, Math.max(0, (avg - 0.12) / 0.7));
    bands.push(Math.pow(v, 0.8));
  }
  // Blend in overall loudness so the wave stays one full shape: on its own the
  // spectrum leaves holes wherever a voice has little energy (often the lowest bands).
  const loud = Math.min(1, (bands.reduce((a, b) => a + b, 0) / Math.max(1, half)) * 2.2);
  return bands.map((b) => 0.4 * b + 0.6 * loud);
}

/** Lays bands out mirrored from the centre (lows in the middle), so the shape is symmetric. */
export function mirrorBands(bands: number[], bars: number): number[] {
  const out = new Array<number>(bars).fill(0);
  const mid = (bars - 1) / 2;
  for (let i = 0; i < bars; i++) {
    const k = Math.min(bands.length - 1, Math.floor(Math.abs(i - mid)));
    out[i] = bands[k] ?? 0;
  }
  return out;
}

function readHsl(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

interface VoiceWaveProps {
  mode: VoiceWaveMode;
  aiName: string;
  getAiAnalyser?: () => AnalyserNode | null;
  getMicAnalyser?: () => AnalyserNode | null;
  /** Used when there is no mic analyser (0..1). */
  micLevel?: number;
  className?: string;
}

/**
 * Live voice visual for the interview: turn chips ("Aria" / "You") plus a mirrored
 * waveform drawn from the real audio — purple while the AI talks, teal for the student.
 */
export function VoiceWave({ mode, aiName, getAiAnalyser, getMicAnalyser, micLevel = 0, className }: VoiceWaveProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const modeRef = useRef(mode);
  const micLevelRef = useRef(micLevel);
  const [userSpeaking, setUserSpeaking] = useState(false);
  const userSpeakingRef = useRef(false);

  modeRef.current = mode;
  micLevelRef.current = micLevel;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let width = 0;
    let height = 0;
    let bars = 0;
    let levels: Float32Array = new Float32Array(0);
    let freq: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(256));
    let colors = { ai: "263 71% 56%", user: "174 84% 32%" };
    let colorsReadAt = 0;
    let lastActiveAt = 0;
    let raf = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const next = Math.max(21, Math.min(61, Math.floor(width / 7)));
      bars = next % 2 === 0 ? next - 1 : next; // odd, so one bar sits on the centre line
      levels = new Float32Array(bars);
    };
    resize();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    ro?.observe(canvas);

    const targetsFor = (t: number): number[] => {
      const m = modeRef.current;
      const half = Math.ceil(bars / 2);
      const analyser = m === "ai" ? getAiAnalyser?.() : m === "user" ? getMicAnalyser?.() : null;
      if (analyser) {
        if (freq.length !== analyser.frequencyBinCount) freq = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
        analyser.getByteFrequencyData(freq);
        return mirrorBands(speechBands(freq, analyser.context.sampleRate, analyser.fftSize, half), bars);
      }
      const out = new Array<number>(bars);
      for (let i = 0; i < bars; i++) {
        const x = i / bars;
        if (m === "ai") {
          // No analyser (e.g. a preview): a speech-like ripple so the AI still looks alive.
          const env = 0.55 + 0.45 * Math.sin(t / 380) * Math.sin(t / 1170);
          out[i] = reduceMotion ? 0.35 : Math.max(0.08, env * (0.45 + 0.35 * Math.sin(t / 140 + i * 0.9) * Math.cos(t / 230 - i * 0.4)));
        } else if (m === "user") {
          const lv = micLevelRef.current;
          out[i] = lv * (0.6 + 0.4 * Math.sin(i * 1.3 + (reduceMotion ? 0 : t / 160)));
        } else if (m === "thinking") {
          out[i] = reduceMotion ? 0.12 : 0.1 + 0.12 * (0.5 + 0.5 * Math.sin(t / 260 - x * 9));
        } else {
          out[i] = reduceMotion ? 0.03 : 0.03 + 0.025 * (0.5 + 0.5 * Math.sin(t / 900 + x * 5));
        }
      }
      return out;
    };

    const draw = (t: number) => {
      raf = requestAnimationFrame(draw);
      if (!width || !height || !bars) return;
      if (t - colorsReadAt > 500) {
        colors = { ai: readHsl("--primary", colors.ai), user: readHsl("--voice-user", colors.user) };
        colorsReadAt = t;
      }

      const m = modeRef.current;
      const targets = targetsFor(t);
      let sum = 0;
      for (let i = 0; i < bars; i++) {
        const target = targets[i] ?? 0;
        const cur = levels[i] ?? 0;
        // Fast attack, slower release: peaks feel immediate, decay looks smooth.
        levels[i] = cur + (target - cur) * (target > cur ? 0.5 : 0.14);
        sum += target;
      }

      if (m === "user") {
        const avg = sum / bars;
        if (avg > USER_ACTIVE_THRESHOLD) lastActiveAt = t;
        const active = t - lastActiveAt < 350;
        if (active !== userSpeakingRef.current) {
          userSpeakingRef.current = active;
          setUserSpeaking(active);
        }
      } else if (userSpeakingRef.current) {
        userSpeakingRef.current = false;
        setUserSpeaking(false);
      }

      const color = m === "user" ? colors.user : colors.ai;
      const idleAlpha = m === "idle" ? 0.35 : 1;
      const gap = bars > 1 ? (width - bars * BAR_WIDTH) / (bars - 1) : 0;
      const maxHalf = height / 2 - 1;
      const mid = height / 2;
      ctx.clearRect(0, 0, width, height);
      for (let i = 0; i < bars; i++) {
        // Taper towards the edges so the wave reads as one shape.
        const taper = 0.15 + 0.85 * Math.pow(Math.sin((Math.PI * (i + 0.5)) / bars), 1.4);
        const lv = levels[i] ?? 0;
        const half = Math.max(MIN_BAR_PX / 2, lv * taper * maxHalf);
        const x = i * (BAR_WIDTH + gap);
        ctx.fillStyle = `hsl(${color} / ${(0.35 + 0.65 * Math.min(1, lv * 1.4)) * idleAlpha})`;
        ctx.beginPath();
        if (typeof ctx.roundRect === "function") ctx.roundRect(x, mid - half, BAR_WIDTH, half * 2, BAR_WIDTH / 2);
        else ctx.rect(x, mid - half, BAR_WIDTH, half * 2);
        ctx.fill();
      }
    };
    raf = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  }, [getAiAnalyser, getMicAnalyser]);

  const aiActive = mode === "ai" || mode === "thinking";
  const userActive = mode === "user";

  return (
    <div data-testid="voice-wave" data-mode={mode} aria-hidden="true" className={cn("flex w-full max-w-md flex-col items-center gap-3", className)}>
      <div className="flex items-center gap-2 text-xs font-medium">
        <span
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-3 py-1 transition-colors duration-300",
            aiActive ? "bg-primary/10 text-primary ring-1 ring-primary/25" : "bg-muted text-muted-foreground",
          )}
        >
          {mode === "thinking" ? <Sparkles className="h-3.5 w-3.5 motion-safe:animate-pulse" /> : <Volume2 className="h-3.5 w-3.5" />}
          {aiName}
        </span>
        <span className="h-px w-5 bg-border" />
        <span
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-3 py-1 transition-colors duration-300",
            userActive
              ? "bg-[hsl(var(--voice-user)/0.1)] text-[hsl(var(--voice-user))] ring-1 ring-[hsl(var(--voice-user)/0.3)]"
              : "bg-muted text-muted-foreground",
          )}
        >
          <Mic className="h-3.5 w-3.5" />
          You
          {userActive && (
            <span className="relative ml-0.5 flex h-1.5 w-1.5">
              {userSpeaking && <span className="absolute inline-flex h-full w-full rounded-full bg-[hsl(var(--voice-user))] opacity-75 motion-safe:animate-ping" />}
              <span className={cn("relative inline-flex h-1.5 w-1.5 rounded-full", userSpeaking ? "bg-[hsl(var(--voice-user))]" : "bg-[hsl(var(--voice-user)/0.4)]")} />
            </span>
          )}
        </span>
      </div>
      <canvas ref={canvasRef} className="h-20 w-full" />
    </div>
  );
}
