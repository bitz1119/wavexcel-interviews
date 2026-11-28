"use client";

import { useEffect, useRef, useState } from "react";
import { ScanFace, VideoOff } from "lucide-react";

import { getStoredCameraStream } from "@/lib/media-stream-store";
import { isAiSpeaking } from "@/lib/proctoring/ai-speaking";
import {
  ProctoringAnalyzer,
  eyeAwayFromBlendshapes,
  headPoseFromMatrix,
  type ProctoringEvent,
} from "@/lib/proctoring/analyzer";
import { cn } from "@/lib/utils";

/**
 * On-device AI proctoring: face count, gaze/head direction and "voice without
 * lip movement", computed in the browser with MediaPipe Face Landmarker.
 * No camera or microphone data leaves the device — only events are reported.
 *
 * The model and WASM runtime load from public CDNs by default; set
 * NEXT_PUBLIC_PROCTORING_WASM_URL / NEXT_PUBLIC_PROCTORING_MODEL_URL to
 * self-host them.
 */

const TASKS_VISION_VERSION = "1.2.3";
const WASM_BASE =
  process.env.NEXT_PUBLIC_PROCTORING_WASM_URL ||
  `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${TASKS_VISION_VERSION}/wasm`;
const MODEL_URL =
  process.env.NEXT_PUBLIC_PROCTORING_MODEL_URL ||
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

const FRAME_INTERVAL_MS = 250;
const SPEECH_RMS_MIN = 0.02;

type MonitorStatus = "starting" | "active" | "camera-off" | "unavailable";

export interface ProctoringMonitorProps {
  enabled: boolean;
  onEvent: (event: ProctoringEvent) => void;
  /** Reported once if proctoring cannot run (camera denied, model failed). */
  onUnavailable?: (reason: string) => void;
  /** Test hook: use this stream instead of the student's camera. */
  streamOverride?: MediaStream | null;
}

export function ProctoringMonitor({ enabled, onEvent, onUnavailable, streamOverride }: ProctoringMonitorProps) {
  const [status, setStatus] = useState<MonitorStatus>("starting");
  const onEventRef = useRef(onEvent);
  const onUnavailableRef = useRef(onUnavailable);
  onEventRef.current = onEvent;
  onUnavailableRef.current = onUnavailable;

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    const ownedStreams: MediaStream[] = [];
    let audioCtx: AudioContext | null = null;
    let landmarker: { detectForVideo: (v: HTMLVideoElement, t: number) => unknown; close: () => void } | null = null;
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;

    const fail = (state: MonitorStatus, reason: string) => {
      if (cancelled) return;
      setStatus(state);
      onUnavailableRef.current?.(reason);
    };

    (async () => {
      // 1. Camera: reuse the stream granted during the pre-interview checklist.
      let camera = streamOverride ?? getStoredCameraStream();
      if (!camera) {
        try {
          camera = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });
          ownedStreams.push(camera);
        } catch {
          fail("camera-off", "Camera unavailable — face and gaze checks are off");
          return;
        }
      }
      video.srcObject = camera;
      await video.play().catch(() => {});

      // 2. Microphone level (separate analysis stream, echo-cancelled).
      let readSpeech: () => boolean = () => false;
      try {
        const mic = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false },
        });
        ownedStreams.push(mic);
        audioCtx = new AudioContext();
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 1024;
        audioCtx.createMediaStreamSource(mic).connect(analyser);
        const buf = new Float32Array(analyser.fftSize);
        let floor = 0.01;
        readSpeech = () => {
          analyser.getFloatTimeDomainData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) sum += buf[i]! * buf[i]!;
          const rms = Math.sqrt(sum / buf.length);
          floor = Math.min(0.05, floor * 0.995 + Math.min(rms, floor * 2) * 0.005);
          return rms > Math.max(SPEECH_RMS_MIN, floor * 3);
        };
      } catch {
        // Without the microphone, only the camera checks run.
      }

      // 3. Face Landmarker (on-device ML).
      try {
        const vision = await import("@mediapipe/tasks-vision");
        const fileset = await vision.FilesetResolver.forVisionTasks(WASM_BASE);
        landmarker = await vision.FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate: "GPU" },
          runningMode: "VIDEO",
          numFaces: 3,
          outputFaceBlendshapes: true,
          outputFacialTransformationMatrixes: true,
        });
      } catch {
        fail("unavailable", "AI proctoring model could not load");
        return;
      }
      if (cancelled) {
        landmarker.close();
        return;
      }

      setStatus("active");
      const analyzer = new ProctoringAnalyzer();
      let lastVideoTime = -1;

      timer = setInterval(() => {
        if (document.hidden || video.readyState < 2 || !landmarker) return;
        if (video.currentTime === lastVideoTime) return;
        lastVideoTime = video.currentTime;
        const now = performance.now();
        let result: {
          faceLandmarks?: unknown[];
          faceBlendshapes?: Array<{ categories: Array<{ categoryName: string; score: number }> }>;
          facialTransformationMatrixes?: Array<{ data: ArrayLike<number> }>;
        };
        try {
          result = landmarker.detectForVideo(video, now) as typeof result;
        } catch {
          return;
        }
        const faces = result.faceLandmarks?.length ?? 0;
        const scores: Record<string, number> = {};
        for (const c of result.faceBlendshapes?.[0]?.categories ?? []) scores[c.categoryName] = c.score;
        const pose = result.facialTransformationMatrixes?.[0]
          ? headPoseFromMatrix(result.facialTransformationMatrixes[0].data)
          : { yawDeg: 0, pitchDeg: 0 };

        const events = analyzer.observe({
          t: now,
          faces,
          ...pose,
          eyeAway: eyeAwayFromBlendshapes(scores),
          mouthOpen: scores.jawOpen,
          speech: readSpeech(),
          aiSpeaking: isAiSpeaking(),
        });
        for (const e of events) onEventRef.current({ ...e, timestamp: Date.now() });
      }, FRAME_INTERVAL_MS);
    })();

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      landmarker?.close();
      void audioCtx?.close().catch(() => {});
      for (const s of ownedStreams) s.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    };
  }, [enabled, streamOverride]);

  if (!enabled) return null;

  const active = status === "active";
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="proctoring-status"
      data-status={status}
      className={cn(
        "fixed bottom-3 left-3 z-[60] inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium shadow-sm backdrop-blur",
        active
          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
          : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
      )}
      title="Face and gaze checks run on this device. Video is never uploaded."
    >
      {status === "camera-off" ? <VideoOff className="h-3.5 w-3.5" /> : <ScanFace className="h-3.5 w-3.5" />}
      {status === "starting" && "Starting AI proctoring…"}
      {active && "AI proctoring on · on-device"}
      {status === "camera-off" && "Camera off · proctoring limited"}
      {status === "unavailable" && "AI proctoring unavailable"}
    </div>
  );
}
