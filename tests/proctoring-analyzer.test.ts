import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  ProctoringAnalyzer,
  eyeAwayFromBlendshapes,
  headPoseFromMatrix,
  type FrameObservation,
} from "../src/lib/proctoring/analyzer";

/** Feeds observations every 250 ms (4 fps) and collects event types. */
function run(frames: Array<Omit<FrameObservation, "t">>, analyzer = new ProctoringAnalyzer()) {
  return frames.flatMap((f, i) => analyzer.observe({ ...f, t: i * 250 })).map((e) => e.type);
}
const repeat = <T,>(n: number, f: T) => Array.from({ length: n }, () => f);
const still = { faces: 1, yawDeg: 0, pitchDeg: 0, eyeAway: 0, mouthOpen: 0.05 };

describe("ProctoringAnalyzer", () => {
  it("stays quiet for a normal, attentive student", () => {
    assert.deepEqual(run(repeat(120, still)), []);
  });

  it("flags a second person after 1.5s, once per cooldown", () => {
    assert.deepEqual(run(repeat(40, { ...still, faces: 2 })), ["multiple_faces"]);
    assert.deepEqual(run(repeat(5, { ...still, faces: 2 })), [], "a 1s blip is ignored");
  });

  it("flags a missing face only after 5s", () => {
    assert.deepEqual(run(repeat(18, { faces: 0 })), []);
    assert.deepEqual(run(repeat(22, { faces: 0 })), ["no_face"]);
  });

  it("flags sustained looking away but not a quick glance", () => {
    assert.deepEqual(run([...repeat(8, { ...still, yawDeg: 45 }), ...repeat(20, still)]), []);
    assert.deepEqual(run(repeat(20, { ...still, yawDeg: -45 })), ["looking_away"]);
    assert.deepEqual(run(repeat(20, { ...still, eyeAway: 0.8 })), ["looking_away"]);
    assert.deepEqual(run(repeat(20, { ...still, pitchDeg: 40 })), ["looking_away"]);
  });

  it("flags speech while the student's lips are still", () => {
    assert.deepEqual(run(repeat(16, { ...still, speech: true })), ["second_voice"]);
  });

  it("does not flag the student's own speech (lips moving)", () => {
    const talking = Array.from({ length: 40 }, (_, i) => ({ ...still, speech: true, mouthOpen: i % 2 ? 0.05 : 0.4 }));
    assert.deepEqual(run(talking), []);
  });

  it("does not flag the AI interviewer's own voice", () => {
    assert.deepEqual(run(repeat(40, { ...still, speech: true, aiSpeaking: true })), []);
  });

  it("re-reports a continuing condition only after its cooldown", () => {
    // 2 faces for 25s at 4fps: first report at 1.5s, next after the 20s cooldown.
    assert.deepEqual(run(repeat(100, { ...still, faces: 2 })), ["multiple_faces", "multiple_faces"]);
  });
});

describe("pose and gaze helpers", () => {
  it("reads yaw and pitch from an identity matrix as straight ahead", () => {
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const pose = headPoseFromMatrix(identity);
    assert.ok(Math.abs(pose.yawDeg) < 1e-9 && Math.abs(pose.pitchDeg) < 1e-9);
  });

  it("reads a 40° head turn", () => {
    const a = (40 * Math.PI) / 180;
    // Rotation about Y, column-major.
    const m = [Math.cos(a), 0, -Math.sin(a), 0, 0, 1, 0, 0, Math.sin(a), 0, Math.cos(a), 0, 0, 0, 0, 1];
    assert.ok(Math.abs(Math.abs(headPoseFromMatrix(m).yawDeg) - 40) < 0.01);
  });

  it("requires both eyes to agree before calling it looking away", () => {
    assert.equal(eyeAwayFromBlendshapes({ eyeLookOutLeft: 0.9, eyeLookInRight: 0.1 }), 0.1);
    assert.equal(eyeAwayFromBlendshapes({ eyeLookDownLeft: 0.8, eyeLookDownRight: 0.7 }), 0.7);
    assert.equal(eyeAwayFromBlendshapes({}), 0);
  });
});
