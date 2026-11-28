/**
 * Tells the proctoring monitor when the AI interviewer's voice is playing, so
 * its audio coming through the speakers is never mistaken for a second voice.
 */
let aiSpeaking = false;
let lastChange = 0;

/** Grace period after the AI stops, for room echo to die down. */
const AFTER_SPEECH_GRACE_MS = 800;

export function setAiSpeaking(speaking: boolean): void {
  if (speaking !== aiSpeaking) {
    aiSpeaking = speaking;
    lastChange = Date.now();
  }
}

export function isAiSpeaking(now = Date.now()): boolean {
  return aiSpeaking || now - lastChange < AFTER_SPEECH_GRACE_MS;
}
