/**
 * Marker turns the chat interface records when the candidate moves between
 * questions. They are stored as SYSTEM messages, so the server only accepts
 * these exact strings from participants (see session.sendMessage).
 */
export const CHAT_PREVIOUS_TRANSITION =
  "[I'd like to go back to the previous question and add more to my answer.]";
export const CHAT_NEXT_TRANSITION = "[I'd like to move on to the next question.]";

export const PARTICIPANT_SYSTEM_MESSAGES: ReadonlySet<string> = new Set([
  CHAT_PREVIOUS_TRANSITION,
  CHAT_NEXT_TRANSITION,
]);

/** True if a participant may store this text as an internal (SYSTEM) turn. */
export function isAllowedParticipantSystemMessage(content: string): boolean {
  return PARTICIPANT_SYSTEM_MESSAGES.has(content);
}
