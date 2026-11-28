/**
 * Turns per-frame camera/microphone observations into proctoring events.
 *
 * Pure and deterministic (time comes from the observations), so the rules
 * can be unit-tested without a camera. The browser monitor feeds it ~4
 * observations per second from on-device face tracking; no video or audio
 * ever leaves the student's machine — only these events are logged.
 */

export type ProctoringEventType = "multiple_faces" | "no_face" | "looking_away" | "second_voice";

export interface ProctoringEvent {
  type: ProctoringEventType;
  timestamp: number;
  /** How long the condition lasted before it was reported, in ms. */
  durationMs: number;
  detail: string;
}

export interface FrameObservation {
  /** Milliseconds (monotonic or wall clock — only differences are used). */
  t: number;
  /** Faces detected in the camera frame. */
  faces: number;
  /** Head rotation of the main face, degrees. */
  yawDeg?: number;
  pitchDeg?: number;
  /** 0..1 — strongest eye-gaze-away blendshape (look out/in/up/down). */
  eyeAway?: number;
  /** 0..1 — how open the main face's mouth is (jaw open blendshape). */
  mouthOpen?: number;
  /** True when the microphone hears speech-level sound. */
  speech?: boolean;
  /** True while the AI interviewer's own voice is playing. */
  aiSpeaking?: boolean;
}

export interface ProctoringThresholds {
  multipleFacesMs: number;
  noFaceMs: number;
  lookingAwayMs: number;
  secondVoiceMs: number;
  yawDeg: number;
  pitchDeg: number;
  eyeAway: number;
  /** Mouth openness range below which the lips are considered still. */
  mouthStillRange: number;
  cooldownMs: Record<ProctoringEventType, number>;
}

export const DEFAULT_THRESHOLDS: ProctoringThresholds = {
  multipleFacesMs: 1500,
  noFaceMs: 5000,
  lookingAwayMs: 4000,
  secondVoiceMs: 2500,
  yawDeg: 32,
  pitchDeg: 28,
  eyeAway: 0.6,
  mouthStillRange: 0.06,
  cooldownMs: {
    multiple_faces: 20_000,
    no_face: 20_000,
    looking_away: 15_000,
    second_voice: 30_000,
  },
};

const DETAILS: Record<ProctoringEventType, string> = {
  multiple_faces: "More than one person visible on camera",
  no_face: "Student not visible on camera",
  looking_away: "Student looked away from the screen",
  second_voice: "Speech detected while the student's lips were not moving",
};

/** Window of mouth readings used to judge lip movement. */
const MOUTH_WINDOW_MS = 1500;

export class ProctoringAnalyzer {
  private readonly th: ProctoringThresholds;
  private since: Partial<Record<ProctoringEventType, number>> = {};
  private lastReported: Partial<Record<ProctoringEventType, number>> = {};
  private mouth: Array<{ t: number; v: number }> = [];

  constructor(thresholds: Partial<ProctoringThresholds> = {}) {
    this.th = {
      ...DEFAULT_THRESHOLDS,
      ...thresholds,
      cooldownMs: { ...DEFAULT_THRESHOLDS.cooldownMs, ...thresholds.cooldownMs },
    };
  }

  /** Feed one observation; returns any events that became reportable. */
  observe(o: FrameObservation): ProctoringEvent[] {
    if (typeof o.mouthOpen === "number" && o.faces === 1) {
      this.mouth.push({ t: o.t, v: o.mouthOpen });
    }
    this.mouth = this.mouth.filter((m) => o.t - m.t <= MOUTH_WINDOW_MS);

    const conditions: Record<ProctoringEventType, boolean> = {
      multiple_faces: o.faces >= 2,
      no_face: o.faces === 0,
      looking_away: o.faces === 1 && this.isLookingAway(o),
      second_voice: o.faces === 1 && !!o.speech && !o.aiSpeaking && this.lipsStill(),
    };
    const required: Record<ProctoringEventType, number> = {
      multiple_faces: this.th.multipleFacesMs,
      no_face: this.th.noFaceMs,
      looking_away: this.th.lookingAwayMs,
      second_voice: this.th.secondVoiceMs,
    };

    const events: ProctoringEvent[] = [];
    for (const type of Object.keys(conditions) as ProctoringEventType[]) {
      if (!conditions[type]) {
        delete this.since[type];
        continue;
      }
      const start = (this.since[type] ??= o.t);
      const duration = o.t - start;
      const last = this.lastReported[type];
      if (duration >= required[type] && (last === undefined || o.t - last >= this.th.cooldownMs[type])) {
        this.lastReported[type] = o.t;
        events.push({ type, timestamp: o.t, durationMs: duration, detail: DETAILS[type] });
      }
    }
    return events;
  }

  private isLookingAway(o: FrameObservation): boolean {
    return (
      Math.abs(o.yawDeg ?? 0) > this.th.yawDeg ||
      Math.abs(o.pitchDeg ?? 0) > this.th.pitchDeg ||
      (o.eyeAway ?? 0) > this.th.eyeAway
    );
  }

  /** Lips still = mouth readings over the last 1.5 s barely change. */
  private lipsStill(): boolean {
    if (this.mouth.length < 3) return false;
    const values = this.mouth.map((m) => m.v);
    return Math.max(...values) - Math.min(...values) < this.th.mouthStillRange;
  }
}

/**
 * Head yaw/pitch (degrees) from MediaPipe's 4x4 column-major facial
 * transformation matrix.
 */
export function headPoseFromMatrix(data: ArrayLike<number>): { yawDeg: number; pitchDeg: number } {
  const r20 = data[2] ?? 0;
  const r21 = data[6] ?? 0;
  const r22 = data[10] ?? 1;
  const toDeg = 180 / Math.PI;
  const yaw = Math.asin(Math.max(-1, Math.min(1, -r20))) * toDeg;
  const pitch = Math.atan2(r21, r22) * toDeg;
  return { yawDeg: yaw, pitchDeg: pitch };
}

/** Strongest "eyes looking away" score from MediaPipe face blendshapes. */
export function eyeAwayFromBlendshapes(scores: Record<string, number>): number {
  const keys = [
    "eyeLookOutLeft",
    "eyeLookOutRight",
    "eyeLookInLeft",
    "eyeLookInRight",
    "eyeLookUpLeft",
    "eyeLookUpRight",
    "eyeLookDownLeft",
    "eyeLookDownRight",
  ];
  // Both eyes must agree, otherwise a squint or blink reads as "looking away".
  const pairs: Array<[string, string]> = [
    ["eyeLookOutLeft", "eyeLookInRight"],
    ["eyeLookInLeft", "eyeLookOutRight"],
    ["eyeLookUpLeft", "eyeLookUpRight"],
    ["eyeLookDownLeft", "eyeLookDownRight"],
  ];
  if (!keys.some((k) => k in scores)) return 0;
  return Math.max(...pairs.map(([a, b]) => Math.min(scores[a] ?? 0, scores[b] ?? 0)));
}
