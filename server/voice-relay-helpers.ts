// Strong: self-referencing commands unlikely to appear as topic descriptions.
const STRONG_END_PATTERNS = [
  /(?:please|let'?s|I\s+want\s+to|can\s+we)\s+end(?:\s+(?:the\s+)?interview)?/i,
  // Require interview/here, or bare "I'm done" — not "I'm done with this question"
  /I'?m\s+done\s+with\s+(?:the\s+)?(?:interview|here)\b/i,
  /I'?m\s+done(?!\s+with\s+(?:this|that|the)\s+question)\s*[!?.]?\s*$/i,
  /that'?s\s+(?:all|it|everything)\b/i,
  /(?:结束面试|结束吧|我(?:答|做)完了|就这样吧|面试结束|(?:我们|咱们)?结束(?:答题|这?题|面试)?吧|(?:没有了?|没了)(?:，|,)?结束(?:吧)?|到这(?:里|儿)(?:就)?(?:行了|结束)?吧?)/,
];

// Contextual: can appear as natural descriptions when the user is talking ABOUT
// interviews (e.g. "my challenge was to finish the interview faster").
// Only matched for short utterances where intent is unambiguous.
const CONTEXTUAL_END_PATTERNS = [
  /(?:end|finish|stop|terminate)\s+(?:the\s+)?interview/i,
];

const USER_END_PATTERNS = [...STRONG_END_PATTERNS, ...CONTEXTUAL_END_PATTERNS];

/**
 * Pre-2026 skip patterns, kept verbatim for the Seed (Volc) path. The bare forms ("move on",
 * "go to the next", "next question") fire inside ordinary answers such as "then we move on to the
 * critical section", so other providers use USER_SKIP_PATTERNS below.
 */
const LEGACY_USER_SKIP_PATTERNS = [
  /(?:let'?s|please|can\s+(?:we|you))\s+(?:move\s+on|skip|proceed|go\s+to\s+(?:the\s+)?next)/i,
  /move\s+on(?:\s+to)?/i,
  /continue\s+to\s+(?:the\s+)?next/i,
  /go\s+(?:on\s+)?to\s+(?:the\s+)?next/i,
  /(?:please|let'?s)\s+end(?:\s+(?:this|here|now))?\.?$/i,
  /skip\s+(?:this|the)\s+(?:question|one|problem)/i,
  /I\s+(?:give\s+up|want\s+to\s+skip|'?d\s+like\s+to\s+skip)/i,
  /next\s+question/i,
  /please\s+(?:move\s+on|skip)/i,
  /(?:跳过|下一(?:个问题|题)|不做了|放弃了?|结束吧|请继续(?:下一|到下))/,
  /(?:我不会|不想做了|不想答了|过吧|换下一)/,
];

/** Requests addressed to the interviewer; safe inside longer utterances. */
const USER_SKIP_PATTERNS = [
  /(?:let'?s|please|can\s+(?:we|you)|could\s+(?:we|you))\s+(?:just\s+)?(?:move\s+on|skip|proceed|go\s+(?:on\s+)?to\s+(?:the\s+)?next)/i,
  /\bI(?:'d|\s+would)\s+(?:like|prefer)\s+to\s+(?:move\s+on|skip|go\s+to\s+the\s+next)/i,
  /\bI\s+want\s+to\s+(?:move\s+on|skip|go\s+to\s+the\s+next)/i,
  /(?:please|let'?s)\s+end(?:\s+(?:this|here|now))?\.?$/i,
  /skip\s+(?:this|the)\s+(?:question|one|problem)/i,
  /I\s+(?:give\s+up|want\s+to\s+skip|'?d\s+like\s+to\s+skip)/i,
  /(?:跳过|下一(?:个问题|题)|不做了|放弃了?|结束吧|请继续(?:下一|到下))/,
  /(?:我不会|不想做了|不想答了|过吧|换下一)/,
  /(?:अगला\s+(?:सवाल|प्रश्न)|अगले\s+(?:सवाल|प्रश्न)\s+पर|skip\s+kar(?:o|te|ein|iye)|agle\s+(?:sawal|question)\s+pe)/i,
];

/** Bare imperatives ("Next question.", "Move on please") — only as a short standalone utterance. */
const SHORT_UTTERANCE_SKIP_PATTERN =
  /^(?:(?:ok(?:ay)?|so|yeah|alright|right|sorry|um+|uh+)[,\s]+)*(?:(?:the\s+)?next\s+(?:question|one)|move\s+on(?:\s+to\s+the\s+next(?:\s+(?:question|one))?)?|go\s+(?:on\s+)?to\s+the\s+next(?:\s+(?:question|one))?|skip(?:\s+(?:it|this))?|pass)(?:[,\s]+please)?[.!?\s]*$/i;
const SHORT_UTTERANCE_SKIP_MAX_WORDS = 8;

const REPLY_INVITES_MORE_PATTERNS_EN = [
  /\b(?:please|feel free to)\s+(?:share|continue|tell|describe|walk|talk|elaborate|expand|bring|mention|add|discuss|raise)\b/i,
  /\b(?:i(?:'d| would)\s+love to hear|i(?:'d| would)\s+appreciate hearing)\b/i,
  /\bwhen you'?re ready\b/i,
  /\bi'?m here (?:to listen|if you(?:'d| would)? like to continue)\b/i,
  /\bif you have\b.*\b(?:i(?:'d| would)\s+appreciate hearing|feel free to share)\b/i,
  /\b(?:could|can|would)\s+you\b/i,
  /\bif (?:there(?:'s| is) anything|you(?:'d| would) like to)\b/i,
];

const REPLY_INVITES_MORE_PATTERNS_ZH = [
  /(?:请|可以|麻烦).{0,4}(?:分享|继续|补充|说明|展开|讲讲|说说)/,
  /(?:我(?:很)?想听|我(?:很)?希望听|欢迎你).{0,6}(?:分享|继续|补充|展开)/,
  /如果你(?:还有|愿意|方便).{0,8}(?:分享|补充|继续)/,
  /你可以.{0,4}(?:继续|分享|补充|展开)/,
  /准备好了?.{0,4}(?:继续|分享|说)/,
];

export function isUserEndRequest(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;

  const words = trimmed.split(/\s+/);
  if (words.length <= 15) {
    return USER_END_PATTERNS.some((p) => p.test(trimmed));
  }

  // Long utterances can naturally mention "end/finish the interview" when
  // discussing interview-related topics. Only check strong patterns against
  // the trailing sentence so descriptive mentions don't trigger a false end.
  const tail = extractTrailingSentence(trimmed);
  return STRONG_END_PATTERNS.some((p) => p.test(tail));
}

function extractTrailingSentence(text: string): string {
  const trimmed = text.trim();

  // Strip trailing punctuation so we can find the boundary before the last sentence.
  const content = trimmed.replace(/[\s.!?。！？]+$/, "");
  if (!content) return trimmed;

  const match = content.match(/[.!?。！？](?=[^.!?。！？]*$)/);
  if (match?.index != null) {
    const after = content.slice(match.index + 1).trim();
    if (after) return after;
  }

  // No sentence boundary — fall back to the last 5 words for safety.
  const words = trimmed.split(/\s+/);
  if (words.length > 5) return words.slice(-5).join(" ");
  return trimmed;
}

export function isUserSkipRequest(text: string, options?: { legacyPatterns?: boolean }): boolean {
  if (isUserEndRequest(text)) return false;
  if (options?.legacyPatterns) return LEGACY_USER_SKIP_PATTERNS.some((pattern) => pattern.test(text));
  if (USER_SKIP_PATTERNS.some((pattern) => pattern.test(text))) return true;
  const trimmed = text.trim();
  return trimmed.split(/\s+/).filter(Boolean).length <= SHORT_UTTERANCE_SKIP_MAX_WORDS
    && SHORT_UTTERANCE_SKIP_PATTERN.test(trimmed);
}

export function responseInvitesUserReply(text: string, isZh: boolean): boolean {
  const normalized = text.trim();
  if (!normalized) return false;

  const patterns = isZh ? REPLY_INVITES_MORE_PATTERNS_ZH : REPLY_INVITES_MORE_PATTERNS_EN;
  return patterns.some((pattern) => pattern.test(normalized));
}

export type ActiveSpeechHoldAction = "release" | "hold" | "rotate";

/**
 * Active microphone input must remain authoritative over a time-based ASR
 * backstop. Rotate a long-running provider session instead of publishing a
 * partial utterance while the participant is still speaking.
 */
export function activeSpeechHoldAction(input: {
  micStillActive: boolean;
  heldForMs: number;
  maxHoldMs: number;
  rotationRecoveryActive?: boolean;
}): ActiveSpeechHoldAction {
  if (input.rotationRecoveryActive) return "hold";
  if (!input.micStillActive) return "release";
  if (input.maxHoldMs > 0 && input.heldForMs >= input.maxHoldMs) return "rotate";
  return "hold";
}

/**
 * Legacy clients do not acknowledge browser playback. For those clients, wait
 * from the first audio chunk (not the pre-request TTS start) so provider
 * time-to-first-byte cannot make the relay transition early.
 */
export function playbackAckFallbackMs(
  totalAudioBytes: number,
  elapsedSinceFirstAudioMs: number,
): number {
  const playbackDurationMs = Math.max(0, totalAudioBytes) / 48;
  const remainingPlaybackMs =
    playbackDurationMs - Math.max(0, elapsedSinceFirstAudioMs);
  return Math.min(
    120_000,
    Math.max(1_500, Math.ceil(remainingPlaybackMs + 1_000)),
  );
}

/** Raw ASR turns per follow-up before the budget is charged anyway. Guards
 *  against a question looping when every follow-up gets barged in on. */
const MAX_TURNS_PER_UNHEARD_FOLLOW_UP = 3;

/** Turns the participant may spend on greetings or "could you repeat that?"
 *  before a spent follow-up budget forces the interview forward regardless. */
const MAX_UNANSWERED_TURNS_BEFORE_ADVANCE = 2;

/**
 * Follow-ups charged against the current question's budget.
 *
 * ASR splits a single spoken answer into several finals, and a follow-up that
 * got barged in on never reached the participant, so raw turn counts overstate
 * what was actually asked. Count the follow-ups the participant heard in full
 * instead — the question announcement is not tracked in the transcript, so every
 * assistant entry there is a follow-up that finished playing. The raw-turn
 * fallback keeps a question from looping when playback keeps getting cut short.
 */
export function countFollowUpsSpent(input: {
  transcript: Array<{ role: "user" | "assistant"; text?: string }>;
  userTurns: number;
  /** Do not charge lines that only acknowledge (no question, no invitation to reply). */
  ignoreAcknowledgements?: boolean;
}): number {
  const heard = input.transcript.reduce(
    (count, entry) => {
      if (entry.role !== "assistant") return count;
      if (input.ignoreAcknowledgements && entry.text != null && isAcknowledgementOnlyLine(entry.text)) {
        return count;
      }
      return count + 1;
    },
    0,
  );
  const rawExchanges = Math.max(0, input.userTurns - 1);
  return Math.max(
    heard,
    Math.floor(rawExchanges / MAX_TURNS_PER_UNHEARD_FOLLOW_UP),
  );
}

/**
 * An interviewer line that neither asks anything nor invites the participant to go on, e.g.
 * "Got it, thanks." Such a line does not spend a follow-up.
 */
export function isAcknowledgementOnlyLine(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (/[?？]/.test(trimmed)) return false;
  if (responseInvitesUserReply(trimmed, false) || responseInvitesUserReply(trimmed, true)) return false;
  // Imperative prompts without a question mark still ask for an answer.
  if (/\b(?:tell me|walk me through|explain|describe|talk (?:me )?(?:through|about)|give me an? |share|elaborate|go ahead|continue)\b/i.test(trimmed)) {
    return false;
  }
  if (/(?:说说|讲讲|介绍|解释|描述|继续|展开|बताइए|बताओ|बताएं|समझाइए)/.test(trimmed)) return false;
  return true;
}

/** Enough substance to be an answer rather than a greeting, a mic check or a
 *  request to repeat the question — each of which arrives as its own ASR turn. */
export function looksLikeSubstantiveAnswer(text: string, isZh: boolean): boolean {
  const trimmed = text.trim();
  if (isZh) return trimmed.replace(/\s+/g, "").length >= 20;
  return trimmed.split(/\s+/).filter(Boolean).length >= 12;
}

/**
 * Whether the current question has an answer on record, so a spent follow-up
 * budget may force a transition. Bounded by turn count as well, or a participant
 * who only ever gives terse replies would never move forward.
 */
export function hasAnsweredCurrentQuestion(input: {
  transcript: Array<{ role: "user" | "assistant"; text: string }>;
  userTurns: number;
  isZh: boolean;
}): boolean {
  if (input.userTurns > MAX_UNANSWERED_TURNS_BEFORE_ADVANCE) return true;
  return input.transcript.some(
    (entry) =>
      entry.role === "user" && looksLikeSubstantiveAnswer(entry.text, input.isZh),
  );
}

export function finalizeTurnBudgetResponse(input: {
  response: string;
  nextToken: string;
  mustAdvance: boolean;
  keepsConversationOpen: boolean;
  transitionResponse: string;
}): { response: string; changed: boolean } {
  if (!input.mustAdvance) {
    return { response: input.response, changed: false };
  }

  if (input.response.includes(input.nextToken) && !input.keepsConversationOpen) {
    return { response: input.response, changed: false };
  }

  const transition = input.transitionResponse.trim();
  return {
    response: `${transition} ${input.nextToken}`,
    changed: true,
  };
}

function normalizeAsrComparisonText(text: string): string {
  const normalized = Array.from(text
    .normalize("NFKC")
    .toLowerCase())
    .map((char) => {
      const code = char.codePointAt(0) ?? 0;
      const isAsciiLetter = code >= 97 && code <= 122;
      const isAsciiDigit = code >= 48 && code <= 57;
      const isCjk =
        (code >= 0x3400 && code <= 0x9fff) ||
        (code >= 0xf900 && code <= 0xfaff);
      return isAsciiLetter || isAsciiDigit || isCjk ? char : " ";
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  const words = normalized.split(" ").filter(Boolean);
  const collapsed: string[] = [];

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const hasLetterRunAfterArticle =
      (word === "a" || word === "an" || word === "the") &&
      i + 2 < words.length &&
      words[i + 1]?.length === 1 &&
      words[i + 2]?.length === 1;

    if (hasLetterRunAfterArticle) {
      collapsed.push(word);
      continue;
    }

    if (word.length === 1 && words[i + 1]?.length === 1) {
      const run = [word];
      while (words[i + 1]?.length === 1) {
        i++;
        run.push(words[i]);
      }
      collapsed.push(run.join(""));
      continue;
    }

    collapsed.push(word);
  }

  return collapsed.join(" ");
}

interface AsrComparisonUnit {
  raw: string;
  normalized: string;
  start: number;
  end: number;
}

function isAsciiLetter(value: string): boolean {
  return value.length === 1 && value >= "a" && value <= "z";
}

function isAsciiDigit(value: string): boolean {
  return value.length === 1 && value >= "0" && value <= "9";
}

function isAsciiAlphaNumeric(value: string): boolean {
  return isAsciiLetter(value) || isAsciiDigit(value);
}

function isCjkChar(value: string): boolean {
  const code = value.codePointAt(0) ?? 0;
  return (
    (code >= 0x3400 && code <= 0x9fff) ||
    (code >= 0xf900 && code <= 0xfaff)
  );
}

function isSingleAsciiLetterUnit(unit: AsrComparisonUnit | undefined): boolean {
  return !!unit && isAsciiLetter(unit.normalized);
}

function createComparisonUnit(raw: string, normalized: string, start: number, end: number): AsrComparisonUnit {
  return { raw, normalized, start, end };
}

function collapseSingleLetterRuns(units: AsrComparisonUnit[]): AsrComparisonUnit[] {
  const collapsed: AsrComparisonUnit[] = [];

  for (let i = 0; i < units.length; i++) {
    const unit = units[i];
    const hasLetterRunAfterArticle =
      (unit.normalized === "a" || unit.normalized === "an" || unit.normalized === "the") &&
      isSingleAsciiLetterUnit(units[i + 1]) &&
      isSingleAsciiLetterUnit(units[i + 2]);

    if (hasLetterRunAfterArticle) {
      collapsed.push(unit);
      continue;
    }

    if (isSingleAsciiLetterUnit(unit) && isSingleAsciiLetterUnit(units[i + 1])) {
      const run = [unit];
      while (isSingleAsciiLetterUnit(units[i + 1])) {
        i++;
        run.push(units[i]);
      }
      collapsed.push(createComparisonUnit(
        run.map((part) => part.raw).join(""),
        run.map((part) => part.normalized).join(""),
        run[0].start,
        run[run.length - 1].end,
      ));
      continue;
    }

    collapsed.push(unit);
  }

  return collapsed;
}

function asrComparisonUnits(text: string): AsrComparisonUnit[] {
  const units: AsrComparisonUnit[] = [];

  for (let i = 0; i < text.length;) {
    const start = i;
    const rawChar = String.fromCodePoint(text.codePointAt(i) ?? 0);
    const normalizedChar = rawChar.normalize("NFKC").toLowerCase();
    i += rawChar.length;

    if (isAsciiAlphaNumeric(normalizedChar)) {
      let raw = rawChar;
      let normalized = normalizedChar;
      let end = i;
      while (i < text.length) {
        const nextRaw = String.fromCodePoint(text.codePointAt(i) ?? 0);
        const nextNormalized = nextRaw.normalize("NFKC").toLowerCase();
        if (!isAsciiAlphaNumeric(nextNormalized)) break;
        raw += nextRaw;
        normalized += nextNormalized;
        i += nextRaw.length;
        end = i;
      }
      units.push(createComparisonUnit(raw, normalized, start, end));
      continue;
    }

    if (isCjkChar(normalizedChar)) {
      units.push(createComparisonUnit(rawChar, normalizedChar, start, i));
    }
  }

  return collapseSingleLetterRuns(units);
}

function countCommonPrefix(a: string[], b: string[]): number {
  let count = 0;
  while (count < a.length && count < b.length && a[count] === b[count]) {
    count++;
  }
  return count;
}

function longestSuffixPrefixOverlap(a: string[], b: string[]): number {
  const max = Math.min(a.length, b.length);
  for (let len = max; len > 0; len--) {
    let matches = true;
    for (let i = 0; i < len; i++) {
      if (a[a.length - len + i] !== b[i]) {
        matches = false;
        break;
      }
    }
    if (matches) return len;
  }
  return 0;
}

function longestCommonSubsequenceLength(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;

  let prev = new Array(b.length + 1).fill(0);
  let curr = new Array(b.length + 1).fill(0);

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      curr[j] = a[i - 1] === b[j - 1]
        ? prev[j - 1] + 1
        : Math.max(prev[j], curr[j - 1]);
    }
    [prev, curr] = [curr, prev];
    curr.fill(0);
  }

  return prev[b.length];
}

function unitSequenceSimilarity(a: string[], b: string[]): number {
  const shorter = Math.min(a.length, b.length);
  if (shorter === 0) return 0;
  return longestCommonSubsequenceLength(a, b) / shorter;
}

function rollingRevisionPrefixThreshold(shorterUnitCount: number): number {
  if (shorterUnitCount <= 0) return Number.POSITIVE_INFINITY;
  if (shorterUnitCount <= 5) {
    return Math.max(2, Math.ceil(shorterUnitCount * 0.5));
  }
  return Math.max(4, Math.ceil(shorterUnitCount * 0.6));
}

function hasApproximateContainedSpan(existing: string[], incoming: string[]): boolean {
  if (incoming.length < 8 || existing.length <= incoming.length) return false;

  const extraWindow = Math.max(2, Math.ceil(incoming.length * 0.25));
  const requiredMatches = Math.max(8, Math.ceil(incoming.length * 0.82));

  for (let start = 0; start < existing.length; start++) {
    const end = Math.min(existing.length, start + incoming.length + extraWindow);
    const window = existing.slice(start, end);
    if (window.length < requiredMatches) break;

    const matches = longestCommonSubsequenceLength(window, incoming);
    if (matches >= requiredMatches) return true;
  }

  return false;
}

function hasRepeatStartBoundary(text: string, start: number): boolean {
  const prefix = text.slice(0, start).trimEnd();
  if (!prefix) return true;
  return /[，。！？、,.!?;；:：]$/.test(prefix);
}

function splitSentenceLikeParts(text: string): string[] {
  return text
    .match(/[^.!?。！？]+[.!?。！？]?/g)
    ?.map((part) => part.trim())
    .filter(Boolean) ?? [text.trim()].filter(Boolean);
}

function containsUnitSpan(haystack: string[], needle: string[]): boolean {
  if (needle.length === 0) return true;
  if (haystack.length < needle.length) return false;
  for (let start = 0; start <= haystack.length - needle.length; start++) {
    let ok = true;
    for (let offset = 0; offset < needle.length; offset++) {
      if (haystack[start + offset] !== needle[offset]) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}

function areAdjacentAsrRevisions(first: string, second: string): boolean {
  const firstUnits = asrComparisonUnits(first).map((unit) => unit.normalized);
  const secondUnits = asrComparisonUnits(second).map((unit) => unit.normalized);
  if (firstUnits.length === 0 || secondUnits.length === 0) return false;

  if (firstUnits.join(" ") === secondUnits.join(" ")) return true;
  if (containsUnitSpan(firstUnits, secondUnits)) return true;
  if (containsUnitSpan(secondUnits, firstUnits)) return true;

  const shorter = Math.min(firstUnits.length, secondUnits.length);
  if (shorter < 3) return false;

  const commonPrefix = countCommonPrefix(firstUnits, secondUnits);
  if (commonPrefix >= rollingRevisionPrefixThreshold(shorter)) return true;

  if (commonPrefix >= 2 && unitSequenceSimilarity(firstUnits, secondUnits) >= 0.82) return true;

  // ASR sometimes misrecognises the first word of a rolling revision
  // (e.g. "Arthur" vs "Artificial") while keeping the rest identical.
  if (shorter >= 6 && unitSequenceSimilarity(firstUnits, secondUnits) >= 0.65) return true;

  return false;
}

function collapseAdjacentSentenceRevisions(text: string): string {
  const parts = splitSentenceLikeParts(text);
  if (parts.length < 2) return text;

  const collapsed: string[] = [];
  for (const part of parts) {
    const previous = collapsed[collapsed.length - 1];
    if (previous && areAdjacentAsrRevisions(previous, part)) {
      const previousLength = asrComparisonUnits(previous).length;
      const nextLength = asrComparisonUnits(part).length;
      collapsed[collapsed.length - 1] = nextLength >= previousLength ? part : previous;
    } else {
      collapsed.push(part);
    }
  }

  return collapsed.reduce((acc, part) => joinAsrTail(acc, part));
}

function isPeriodArtifactSegment(part: string): boolean {
  const trimmed = part.trim();
  if (!/\.$/.test(trimmed)) return false;
  const stripped = trimmed.replace(/\.+$/, "").trim();
  if (/[\u4e00-\u9fff\u3400-\u4dbf]/.test(stripped)) return false;
  const wordCount = stripped.split(/\s+/).filter(Boolean).length;
  return wordCount >= 1 && wordCount <= 3;
}

function stripIsolatedCjk(text: string): string {
  const totalChars = text.replace(/\s+/g, "").length;
  if (totalChars === 0) return text;
  const cjkChars = (text.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length;
  if (cjkChars === 0) return text;
  if (cjkChars / totalChars > 0.2) return text;

  return text
    .replace(/[.。]?[\u4e00-\u9fff\u3400-\u4dbf]+[.。]?/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function cleanPeriodRunArtifacts(text: string): string {
  const deduped = collapseAdjacentSentenceRevisions(stripIsolatedCjk(text));
  const parts = splitSentenceLikeParts(deduped);
  if (parts.length < 3) {
    return deduped.replace(/[.?]\s+([a-z])/g, " $1");
  }

  const result: string[] = [];
  let i = 0;

  while (i < parts.length) {
    let runEnd = i;
    while (runEnd < parts.length && isPeriodArtifactSegment(parts[runEnd])) {
      runEnd++;
    }

    const runLen = runEnd - i;
    if (runLen >= 3) {
      const joined = parts.slice(i, runEnd)
        .map(p => p.replace(/\.+$/, "").trim())
        .filter(Boolean)
        .join(" ");
      const collapsed = collapseAdjacentSentenceRevisions(joined + ".");
      result.push(collapsed);
      i = runEnd;
    } else {
      result.push(parts[i]);
      i++;
    }
  }

  if (result.length === 0) return deduped.replace(/[.?]\s+([a-z])/g, " $1");
  const joined = result.reduce((acc, part) => joinAsrTail(acc, part));
  return joined.replace(/[.?]\s+([a-z])/g, " $1");
}

export function collapseInternalAsrRepetitions(text: string): string {
  let out = collapseAdjacentSentenceRevisions(text);
  out = cleanPeriodRunArtifacts(out);

  for (let pass = 0; pass < 10; pass++) {
    const units = asrComparisonUnits(out);
    const norm = units.map((unit) => unit.normalized);
    let changed = false;

    for (let start = 0; start < units.length; start++) {
      if (!hasRepeatStartBoundary(out, units[start].start)) continue;

      const maxLen = Math.min(80, Math.floor((units.length - start) / 2));
      for (let len = maxLen; len >= 10; len--) {
        const first = norm.slice(start, start + len);
        const second = norm.slice(start + len, start + len * 2);
        if (countCommonPrefix(first, second) < Math.min(6, len)) continue;
        if (unitSequenceSimilarity(first, second) < 0.86) continue;

        const removeStart = units[start + len].start;
        const removeEnd = units[start + len * 2 - 1].end;
        out = `${out.slice(0, removeStart)}${out.slice(removeEnd)}`;
        out = out.replace(/([，。！？、,.!?;；:：])\1+/g, "$1");
        changed = true;
        break;
      }
      if (changed) break;
    }

    if (!changed) return out;
  }

  return out;
}

function joinAsrTail(existing: string, tail: string): string {
  const trimmedTail = tail.trimStart();
  if (!trimmedTail) return existing;

  const last = existing.trimEnd().slice(-1);
  const first = trimmedTail[0];
  if (/[，。！？、,.!?;；:：)]/.test(first)) {
    if (last && /[，。！？、,.!?;；:：]/.test(last)) {
      return `${existing}${trimmedTail.slice(1)}`;
    }
    return `${existing}${trimmedTail}`;
  }

  if (/[。！？]/.test(last) && isCjkChar(first)) return `${existing}${trimmedTail}`;
  if (last && isCjkChar(last) && isCjkChar(first)) return `${existing}${trimmedTail}`;
  return `${existing} ${trimmedTail}`;
}

function incomingTailAfterOverlap(incoming: string, units: AsrComparisonUnit[], overlap: number): string {
  if (overlap <= 0) return incoming.trim();
  if (overlap >= units.length) return "";
  return incoming.slice(units[overlap - 1].end);
}

export function isAsrRollingRevision(existing: string, incoming: string): boolean {
  const a = existing.replace(/\s+/g, " ").trim();
  const b = incoming.replace(/\s+/g, " ").trim();
  if (!a || !b) return false;

  const an = normalizeAsrComparisonText(a);
  const bn = normalizeAsrComparisonText(b);
  if (!bn || an === bn || an.includes(bn) || bn.includes(an)) return true;

  const aUnits = asrComparisonUnits(a);
  const bUnits = asrComparisonUnits(b);
  const aNorm = aUnits.map((unit) => unit.normalized);
  const bNorm = bUnits.map((unit) => unit.normalized);
  const shorter = Math.min(aNorm.length, bNorm.length);
  if (shorter <= 0) return false;

  const commonPrefix = countCommonPrefix(aNorm, bNorm);
  const revisionThreshold = rollingRevisionPrefixThreshold(shorter);
  if (commonPrefix >= revisionThreshold) return true;

  const overlap = longestSuffixPrefixOverlap(aNorm, bNorm);
  if (overlap >= Math.min(3, shorter)) return true;

  return hasApproximateContainedSpan(aNorm, bNorm);
}

export function shouldSuppressAnsweredAsrFinal(
  answeredUserText: string,
  incoming: string,
): boolean {
  const answered = answeredUserText.replace(/\s+/g, " ").trim();
  const text = incoming.replace(/\s+/g, " ").trim();
  if (!answered || !text) return false;

  const answeredKey = normalizeAsrComparisonText(answered);
  const textKey = normalizeAsrComparisonText(text);
  if (answeredKey === textKey) return true;

  // A short acknowledgement can legitimately start the participant's next answer
  // (for example, "Yes." followed by "Yes, and so I think..."). Do not treat the
  // later, substantially longer turn as a rolling revision of the acknowledgement.
  const answeredUnits = asrComparisonUnits(answered).length;
  const incomingUnits = asrComparisonUnits(text).length;
  if (answeredUnits <= 2 && incomingUnits >= answeredUnits + 3) return false;

  return isAsrRollingRevision(answered, text);
}

export interface RecentAsrFinal {
  text: string;
  at: number;
}

export function shouldSuppressRecentAsrFinal(
  incoming: string,
  recentFinals: readonly RecentAsrFinal[],
  now = Date.now(),
  options?: {
    ttlMs?: number;
    minComparisonUnits?: number;
  },
): boolean {
  const text = incoming.replace(/\s+/g, " ").trim();
  if (!text) return false;

  const minComparisonUnits = options?.minComparisonUnits ?? 8;
  if (asrComparisonUnits(text).length < minComparisonUnits) return false;

  const ttlMs = options?.ttlMs ?? 90_000;
  return recentFinals.some((entry) => (
    now - entry.at <= ttlMs &&
    shouldSuppressAnsweredAsrFinal(entry.text, text)
  ));
}

export function shouldHoldBargeInInterimForFinal(input: {
  text: string;
  definite: boolean;
  ttsSpeaking: boolean;
  endingInterview: boolean;
}): boolean {
  return (
    !input.endingInterview &&
    input.ttsSpeaking &&
    !input.definite &&
    input.text.trim().length >= 2
  );
}

/** Reconcile a task-local snapshot without letting it overwrite a previous task. */
export function combineAsrSessionText(carried: string, current: string, authoritative: boolean): string {
  // A new provider task only heard audio after the handoff. Its corrections own
  // that task's draft, never the speech retained from the previous task.
  if (!carried) return current;
  if (authoritative) return [carried.trim(), current.trim()].filter(Boolean).join(" ");
  return mergeAsrSegments(carried, current);
}

/**
 * Volcengine ASR streams are rolling hypotheses, not guaranteed deltas. Merge them as revisions
 * when they heavily overlap; append only when the incoming text is a true continuation.
 */
export function mergeAsrSegments(existing: string, incoming: string): string {
  const a = collapseInternalAsrRepetitions(existing.replace(/\s+/g, " ").trim());
  const b = collapseInternalAsrRepetitions(incoming.replace(/\s+/g, " ").trim());
  if (!a) return b;
  if (!b) return a;

  const an = normalizeAsrComparisonText(a);
  const bn = normalizeAsrComparisonText(b);
  if (!bn || an === bn || an.includes(bn)) return a;
  if (bn.includes(an)) return b;

  const aUnits = asrComparisonUnits(a);
  const bUnits = asrComparisonUnits(b);
  const aNorm = aUnits.map((unit) => unit.normalized);
  const bNorm = bUnits.map((unit) => unit.normalized);
  const shorter = Math.min(aNorm.length, bNorm.length);

  if (shorter > 0) {
    const commonPrefix = countCommonPrefix(aNorm, bNorm);
    const revisionThreshold = rollingRevisionPrefixThreshold(shorter);
    if (commonPrefix >= revisionThreshold) {
      return bNorm.length >= aNorm.length ? b : a;
    }

    if (commonPrefix >= 2 && unitSequenceSimilarity(aNorm, bNorm) >= 0.82) {
      return bNorm.length >= aNorm.length ? b : a;
    }

    const overlap = longestSuffixPrefixOverlap(aNorm, bNorm);
    if (overlap >= Math.min(3, shorter)) {
      const tail = incomingTailAfterOverlap(b, bUnits, overlap);
      return joinAsrTail(a, tail);
    }

    if (bNorm.length <= 4 && overlap > 0) {
      const tail = incomingTailAfterOverlap(b, bUnits, overlap);
      return joinAsrTail(a, tail);
    }

    if (shorter >= 6 && unitSequenceSimilarity(aNorm, bNorm) >= 0.65) {
      return bNorm.length >= aNorm.length ? b : a;
    }
  }

  return joinAsrTail(a, b);
}

/**
 * Trim the overlapping prefix of `incoming` that repeats the tail of `previous`.
 * Handles the case where a 30s ASR rotation splits continuous speech, causing the
 * continuation (barge-in) to repeat the end of the committed turn.
 * Tolerates up to 3 leading connector tokens ("And", "So", etc.) in `incoming`
 * that may precede the overlapping span.
 */
export function trimCrossTurnOverlap(previous: string, incoming: string): string {
  if (!previous || !incoming) return incoming;

  const prevUnits = asrComparisonUnits(previous);
  const incUnits = asrComparisonUnits(incoming);
  const prevNorm = prevUnits.map((u) => u.normalized);
  const incNorm = incUnits.map((u) => u.normalized);

  if (prevNorm.length < 3 || incNorm.length < 3) return incoming;

  const maxSkip = Math.min(3, incNorm.length - 3);
  for (let skip = 0; skip <= maxSkip; skip++) {
    const overlap = longestSuffixPrefixOverlap(prevNorm, incNorm.slice(skip));
    if (overlap >= 3) {
      const trimAt = skip + overlap;
      const tail = incomingTailAfterOverlap(incoming, incUnits, trimAt);
      return tail.trim() || incoming;
    }
  }

  return incoming;
}

/**
 * Volcengine runs with `result_type: "full"`, so every response packet repeats the whole
 * transcript for the session: all endpointed sentence segments plus the one in progress.
 * Treating each `utterances[]` entry as a fresh result therefore re-delivers finished
 * segments on every audio packet. Track the provider's own cumulative text instead and use
 * the segment list only to learn whether the newest segment has been endpointed.
 */
export interface AsrSessionState {
  /** Latest cumulative transcript the provider reported for this websocket session. */
  sessionText: string;
  /** Portion of `sessionText` already committed as a user turn. */
  committedPrefix: string;
  /** Last uncommitted text handed to the relay, for exact change detection. */
  lastEmittedText: string;
  /** Endpointing state of the last update, so a settled segment is reported once. */
  lastEmittedDefinite: boolean;
}

export interface AsrResultPacket {
  text?: string;
  utterances?: readonly { text?: string; definite?: boolean }[];
  isLastPackage?: boolean;
}

export interface AsrSessionUpdate {
  /** Speech in this session that has not been committed as a turn yet. */
  text: string;
  /** Whether the provider has endpointed the newest segment. */
  definite: boolean;
  /** Whether this update says anything the previous one did not. */
  changed: boolean;
}

export function createAsrSessionState(): AsrSessionState {
  return {
    sessionText: "",
    committedPrefix: "",
    lastEmittedText: "",
    lastEmittedDefinite: false,
  };
}

export function resetAsrSessionState(state: AsrSessionState): void {
  state.sessionText = "";
  state.committedPrefix = "";
  state.lastEmittedText = "";
  state.lastEmittedDefinite = false;
}

/** Mark everything reported so far as spoken for, so later packets only yield new speech. */
export function markAsrSessionCommitted(state: AsrSessionState): void {
  state.committedPrefix = state.sessionText;
  state.lastEmittedText = "";
  state.lastEmittedDefinite = false;
}

function uncommittedAsrTail(sessionText: string, committedPrefix: string): string {
  if (!committedPrefix) return sessionText;
  if (sessionText === committedPrefix) return "";
  if (sessionText.startsWith(committedPrefix)) {
    return sessionText.slice(committedPrefix.length).trim();
  }

  // A verbatim prefix covers the normal cases: the provider only rewords a segment during the
  // `enable_nonstream` second pass, which runs before the segment is reported as definite and
  // therefore before it can be committed. When a commit does land mid-segment, that segment
  // keeps growing from the same words. Anything else is treated as a revision and located
  // fuzzily, falling back to the duplicate-turn guards downstream.
  const tail = trimCrossTurnOverlap(committedPrefix, sessionText);
  if (tail !== sessionText) return tail.trim();
  return isAsrRollingRevision(committedPrefix, sessionText) ? "" : sessionText;
}

export function deriveAsrSessionUpdate(
  state: AsrSessionState,
  packet: AsrResultPacket,
  authoritative = false,
): AsrSessionUpdate {
  const utterances = packet.utterances ?? [];

  let joined = "";
  // The newest segment carrying words is what says whether the speaker has stopped; earlier ones
  // are settled history the provider keeps resending. Empty entries must be skipped rather than
  // treated as the newest segment: the provider opens the next (still empty) utterance in the very
  // packet that endpoints the previous one, so reading the literal last element reports
  // `definite: false` for the rest of the session and the turn never commits.
  let newestSpokenDefinite: boolean | null = null;
  for (const utterance of utterances) {
    const part = (utterance.text ?? "").trim();
    if (!part) continue;
    joined = joined ? joinAsrTail(joined, part) : part;
    newestSpokenDefinite = !!utterance.definite;
  }

  const sessionText = (packet.text ?? "").trim() || joined;

  const definite = newestSpokenDefinite ?? !!packet.isLastPackage;

  if (!sessionText) {
    if (authoritative) {
      const changed = !!state.lastEmittedText;
      state.sessionText = "";
      state.lastEmittedText = "";
      state.lastEmittedDefinite = definite;
      return { text: "", definite, changed };
    }
    return { text: state.lastEmittedText, definite, changed: false };
  }

  state.sessionText = sessionText;

  const text = uncommittedAsrTail(sessionText, state.committedPrefix);
  // Endpointing counts as news even when the wording is unchanged, but only while there is
  // uncommitted speech for it to apply to.
  // An authoritative correction can retract only the uncommitted tail while
  // keeping settled history. It must still clear the browser's previous draft.
  const changed = (!!text || (authoritative && !!state.lastEmittedText)) && (
    normalizeAsrComparisonText(text) !== normalizeAsrComparisonText(state.lastEmittedText) ||
    definite !== state.lastEmittedDefinite
  );
  state.lastEmittedText = text;
  state.lastEmittedDefinite = definite;

  return { text, definite, changed };
}

/**
 * How long to keep a turn open before committing it, measured purely from when the transcript last
 * grew: that gap is the only evidence that the speaker has stopped rather than paused.
 *
 * Note there is deliberately no turn-age input. Budgeting the window from the turn's first
 * endpoint made tolerance shrink the longer someone talked, so a multi-part answer
 * ("first… second… and third…") was committed on a one-second pause mid-list; the assistant
 * started replying and the rest of the sentence arrived as a barge-in, splitting one answer across
 * several turns. Someone three sentences in needs at least as much room to breathe as someone one
 * sentence in. Total hold is bounded elsewhere, by the max-hold and session-rotation valves.
 */
export function asrPendingFinalDelayMs(input: {
  coalesceTargetMs: number;
  quietFloorMs: number;
  quietElapsedMs: number;
}): number {
  const target = Math.max(input.coalesceTargetMs, input.quietFloorMs);
  return Math.max(0, target - input.quietElapsedMs);
}

/**
 * The scripted question a closing summary belongs to, or `null` when there is
 * nothing left to summarize.
 *
 * Once the last question is finished the index deliberately sits one past the
 * end while the wrap-up question ("anything else?") is answered, and that final
 * question's summary has already been recorded. Indexing there yields
 * `undefined`, so callers must not reach for `.text` unguarded.
 */
export function questionAwaitingSummary<T>(
  questions: readonly T[],
  currentQuestionIndex: number,
  transcriptLength: number,
): T | null {
  if (transcriptLength <= 0) return null;
  return questions[currentQuestionIndex] ?? null;
}

// ── Turn-end classification (non-Seed providers) ─────────────────────────

export type AsrTurnTail = "ack" | "complete" | "incomplete" | "filler_only";

/** Hesitation sounds and discourse fillers (Indian English, Hindi, Hinglish). */
const TURN_FILLER_WORDS = new Set([
  "um", "umm", "ummm", "uhm", "uh", "uhh", "uhhh", "hmm", "hmmm", "hm", "mm", "mmm", "erm", "er", "ah", "ahh",
  "aa", "aaa", "aah", "eh", "matlab", "haan", "toh", "to", "so", "like", "basically", "actually", "well",
  "अं", "उम", "उम्म", "हम्म", "आ", "मतलब", "तो", "हाँ", "हां",
]);

/**
 * Words that cannot end a finished sentence: connectors, articles, most prepositions and possessives.
 * A trailing one of these marks the turn incomplete whatever its length.
 */
const TURN_DANGLING_WORDS = new Set([
  "and", "or", "but", "because", "cause", "coz", "cuz", "since", "then", "which", "who", "whom",
  "whose", "where", "when", "while", "if", "unless", "than", "like", "plus",
  "the", "a", "an", "to", "for", "with", "without", "in", "at", "by",
  "from", "about", "into", "onto", "between", "as", "my", "your", "our", "their",
  "his", "its", "i", "we", "i'm", "it's", "there's",
  "um", "umm", "uh", "hmm", "erm", "matlab", "toh", "aur", "ya", "lekin", "par", "ki", "ke", "ka", "ko",
  "mein", "se", "jaise", "kyunki", "phir", "agar", "jab", "jo", "jisme", "jismein", "jiske", "jiski",
  "jiska", "jisse", "jise", "jaha", "jahan",
  "और", "या", "लेकिन", "पर", "तो", "कि", "के", "का", "की", "को", "में", "से", "मतलब", "जैसे", "क्योंकि", "फिर", "अगर", "जब",
  "जो", "जिसमें", "जिसके", "जिसकी", "जिसका", "जिससे", "जिसे", "जहाँ", "जहां", "यानी", "ताकि",
]);

/**
 * Words that often end a complete sentence ("I'm not sure about that.", "Then we retry and so on.",
 * "Yes, we can.") but leave a very short clause hanging ("Basically you can.", "Just."). They mark
 * the turn incomplete only when the last clause has at most TURN_WEAK_DANGLING_MAX_WORDS words.
 */
const TURN_WEAK_DANGLING_WORDS = new Set([
  "so", "that", "this", "these", "those", "some", "any", "of", "on", "over", "under", "through", "her",
  "just", "very", "really", "also", "basically", "actually", "not",
  "can", "could", "will", "would", "should", "might", "must", "have", "has", "had", "do", "does", "did",
]);
const TURN_WEAK_DANGLING_MAX_WORDS = 2;

/** A two-word fragment opening with one of these is a cut-off noun phrase ("The projected."). */
const TURN_FRAGMENT_OPENERS = new Set(["the", "my", "our", "your", "their", "his", "her", "its"]);

/** A trailing copula is dangling ("…good example of is") unless it closes a clause ("that's what it is"). */
const TURN_COPULAS = new Set(["is", "are", "was", "were", "be", "been", "am"]);
const COPULA_CLOSERS = new Set(["it", "that", "this", "what", "who", "there", "here", "which", "they", "he", "she", "i", "we", "you"]);

/** Short replies that are complete on their own: acknowledgements, closers and "I don't know". */
const TURN_ACK_PATTERN = new RegExp(
  "^(?:(?:yes|yeah|yep|yup|yes sir|yes ma'?am|no|nope|nah|okay|ok|sure|right|correct|exactly|got it|"
  + "alright|all right|fine|thank you|thanks|no idea|not sure|i'?m not sure|i see|understood|"
  + "definitely|absolutely|of course|that'?s it|that'?s all|that is all|that'?s about it|that'?s all i have|"
  + "not really|nothing else|nothing more|nothing much|i'?m done|i am done|done|"
  + "i don'?t know|don'?t know|dunno|no clue|i have no idea|"
  + "haan|haan ji|han ji|ji|ji haan|ji han|nahi|nahin|na|theek hai|thik hai|achha|acha|accha|bilkul|"
  + "pata nahi|pata nahin|nahi pata|nahin pata|maloom nahi|malum nahi|"
  + "हाँ|हां|हाँ जी|हां जी|जी|जी हाँ|जी हां|नहीं|ना|ठीक है|अच्छा|बिल्कुल|"
  + "पता नहीं|नहीं पता|मालूम नहीं|मुझे नहीं पता|मुझे पता नहीं)"
  + "(?:\\s+(?:sir|ma'?am|ji|please))?)"
  + "(?:\\s+(?:yes|yeah|okay|ok|sure|ji|thanks|thank you|definitely|absolutely|of course|sir|ma'?am))?$",
  "u",
);

/** Single words that only acknowledge; a barge-in made of these alone is a backchannel. */
const TURN_ACK_WORDS = new Set([
  "yes", "yeah", "yep", "yup", "yah", "ya", "no", "nope", "nah", "okay", "ok", "sure", "right", "correct",
  "exactly", "alright", "fine", "thanks", "got", "it", "true", "definitely", "absolutely", "cool", "nice",
  "great", "good", "sir", "ma'am", "maam", "please",
  "haan", "han", "ji", "nahi", "nahin", "na", "theek", "thik", "hai", "achha", "acha", "accha", "bilkul",
  "हाँ", "हां", "जी", "नहीं", "ना", "ठीक", "है", "अच्छा", "बिल्कुल",
]);

const TURN_THINKING_PATTERN = new RegExp(
  "(?:\\blet me (?:think|see|recall|remember|check)\\b|\\bone (?:sec|second|moment|minute)\\b|"
  + "\\bjust a (?:sec|second|moment|minute)\\b|\\bgive me a (?:sec|second|moment|minute)\\b|\\bhold on\\b|"
  + "\\bi(?:'m| am) thinking\\b|\\bwhat i(?:'m| am) (?:saying|trying to say)(?:\\s+(?:basically|actually|like))?\\s*$|\\bhow (?:do|should) i (?:put|say) (?:it|this)\\b|\\bwhat (?:is|was) it called\\b|"
  + "\\bek (?:min(?:ute)?|sec(?:ond)?|second)\\b|\\bsochne do\\b|\\bsoch(?:ne)? (?:raha|rahi|rha|rhi)\\b|"
  + "\\byaad (?:kar(?:ne)? do|nahi aa raha)\\b|"
  + "एक मिनट|एक सेकंड|सोचने दो|सोच रहा|सोच रही|याद करने दो)",
  "iu",
);

function turnWords(text: string): string[] {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u2019]/g, "'")
    .replace(/[^\p{L}\p{M}\p{N}'\s]/gu, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^'+|'+$/g, ""))
    .filter(Boolean);
}

/** Words of the last clause without leading fillers ("um Basically you can" -> ["you", "can"]). */
function coreClauseWords(text: string): string[] {
  const words = turnWords(lastClause(text));
  let start = 0;
  while (start < words.length - 1 && TURN_FILLER_WORDS.has(words[start])) start++;
  return words.slice(start);
}

/** Last sentence-like clause, so thinking phrases early in a long answer do not count. */
function lastClause(text: string): string {
  const content = text.trim().replace(/[\s.!?।。！？]+$/u, "");
  const idx = Math.max(
    content.lastIndexOf("."), content.lastIndexOf("?"), content.lastIndexOf("!"),
    content.lastIndexOf("।"), content.lastIndexOf("。"),
  );
  return idx >= 0 ? content.slice(idx + 1) : content;
}

/**
 * Whether a recognized turn sounds finished. Sarvam punctuates every final, so a trailing period is
 * no evidence of completeness; the decision rests on the words themselves.
 */
export function classifyAsrTurnTail(text: string): AsrTurnTail {
  const trimmed = text.trim();
  const words = turnWords(trimmed);
  if (words.length === 0) return "filler_only";

  let start = 0;
  while (start < words.length - 1 && TURN_FILLER_WORDS.has(words[start]) && words[start] !== "haan") start++;
  const core = words.slice(start).join(" ");
  if (TURN_ACK_PATTERN.test(core)) return "ack";

  if (words.every((w) => TURN_FILLER_WORDS.has(w))) return "filler_only";

  if (/[,，、;:\-–—]\s*$/u.test(trimmed) || /(?:\.\.\.|…)\s*$/u.test(trimmed)) return "incomplete";
  if (TURN_THINKING_PATTERN.test(lastClause(trimmed))) return "incomplete";

  const last = words[words.length - 1];
  const prev = words[words.length - 2];
  if (TURN_DANGLING_WORDS.has(last)) return "incomplete";
  if (TURN_COPULAS.has(last) && !(prev && COPULA_CLOSERS.has(prev))) return "incomplete";

  if (/[?？]\s*$/u.test(trimmed) && words.length <= 12) return "ack";

  const clause = coreClauseWords(trimmed);
  if (TURN_WEAK_DANGLING_WORDS.has(last) && clause.length <= TURN_WEAK_DANGLING_MAX_WORDS) return "incomplete";
  // A cut-off noun phrase ("The projected."); bare one- or two-word answers ("Python.", "Mutex locks.")
  // stay complete so a [NEXT] after them is honoured.
  if (clause.length <= 2 && TURN_FRAGMENT_OPENERS.has(clause[0])) return "incomplete";

  return "complete";
}

/**
 * Coalesce window for a pending final on non-Seed providers: short acknowledgements commit fast,
 * unfinished thoughts and bare fillers wait longest, long complete answers get breathing room.
 */
export function asrCoalesceTargetMs(input: {
  text: string;
  normalMs: number;
  longMs: number;
  ackMs: number;
  incompleteMs: number;
}): number {
  const tail = classifyAsrTurnTail(input.text);
  if (tail === "ack") return input.ackMs;
  if (tail === "incomplete" || tail === "filler_only") return input.incompleteMs;
  // A one- or two-word answer is complete for [NEXT] purposes but is often a fragment the candidate
  // will continue, so it waits a little longer than an ordinary sentence (timing only).
  if (coreClauseWords(input.text).length <= 2) return Math.round((input.normalMs + input.incompleteMs) / 2);
  const wordCount = input.text.split(/\s+/).filter(Boolean).length;
  if (wordCount >= 18 || input.text.length >= 120) return input.longMs;
  return input.normalMs;
}

const BARGE_IN_INTERRUPT_PATTERN = new RegExp(
  "(?:\\b(?:wait|stop|sorry|excuse me|hold on|one (?:sec|second|minute)|ruko|rukiye|ek (?:min(?:ute)?|sec(?:ond)?))\\b|रुको|रुकिए|एक मिनट)",
  "iu",
);

/** Most of the candidate's words also appear in what the interviewer is saying: speaker echo. */
export function isLikelyTtsEcho(candidate: string, spokenText: string): boolean {
  const words = turnWords(candidate);
  if (words.length === 0 || !spokenText.trim()) return false;
  const spoken = new Set(turnWords(spokenText));
  if (spoken.size === 0) return false;
  const overlap = words.filter((w) => spoken.has(w)).length;
  return overlap / words.length >= 0.6;
}

/**
 * Extra evidence required before non-Seed ASR text stops interviewer playback: an explicit
 * interrupt word, or at least two content words (not fillers or acknowledgements) that are not an
 * echo of the playback.
 */
export function isConfirmedBargeIn(candidate: string, spokenText: string): boolean {
  const words = turnWords(candidate);
  if (words.length === 0) return false;
  const interrupt = BARGE_IN_INTERRUPT_PATTERN.test(candidate);
  if (interrupt && !(spokenText && BARGE_IN_INTERRUPT_PATTERN.test(spokenText) && isLikelyTtsEcho(candidate, spokenText))) {
    return true;
  }
  // Backchannels ("Okay sure", "Yes yes", "Haan ji") are listening noises, not an interruption.
  const realWords = words.filter((w) => !TURN_FILLER_WORDS.has(w) && !TURN_ACK_WORDS.has(w));
  if (realWords.length < 2) return false;
  // Judge the newest words: an uncommitted tail can start with echo and end with real speech.
  return !isLikelyTtsEcho(words.slice(-6).join(" "), spokenText);
}

// ── Turn-taking: wait for the speaker to finish ──────────────────────────────

export type AsrFinalCoalesceClass = "short" | "normal" | "long";

/**
 * A whole reply that is only an acknowledgement ("Yes.", "Okay, sure.", "Haan ji.").
 * Matching the whole utterance matters: providers such as Sarvam end every segment
 * with a full stop, so "Yeah. What I am saying basically." is the start of an answer,
 * not a finished "yeah".
 */
const SHORT_REPLY_PATTERN =
  /^(?:(?:yes|yeah|yep|yup|no|nope|okay|ok|sure|right|correct|exactly|done|ready|hello|hi|thanks|thank you|haan|han|ha|nahi|nahin|ji)[\s,.!]*){1,3}$/i;

/**
 * How long a finalized segment should wait for more speech before the turn is committed:
 * "short" only for a bare acknowledgement or a short question, "long" for long answers
 * (people pause to think mid-answer), "normal" otherwise.
 */
export function asrFinalCoalesceClass(text: string): AsrFinalCoalesceClass {
  const trimmed = text.trim();
  const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
  if (wordCount >= 18 || trimmed.length >= 120) return "long";
  if (wordCount <= 9 && /[?？]\s*$/.test(trimmed)) return "short";
  if (SHORT_REPLY_PATTERN.test(trimmed)) return "short";
  return "normal";
}

/**
 * Provider voice-activity signals (Sarvam `vad.speech_start` / `vad.speech_end`).
 * They arrive as soon as the speaker starts talking again, well before any transcript,
 * so the relay can keep a pending turn open instead of answering mid-sentence.
 */
export interface ProviderSpeechState {
  /** Utterance currently being spoken, or -1 when none. */
  utteranceIdx: number;
  startedAt: number;
  endedAt: number;
}

export function createProviderSpeechState(): ProviderSpeechState {
  return { utteranceIdx: -1, startedAt: 0, endedAt: 0 };
}

export function noteProviderSpeechEvent(
  state: ProviderSpeechState,
  event: { type: "start" | "end" | "final"; utteranceIdx?: number },
  now: number,
): void {
  if (event.type === "start") {
    state.utteranceIdx = event.utteranceIdx ?? state.utteranceIdx + 1;
    state.startedAt = now;
    state.endedAt = 0;
    return;
  }
  if (state.utteranceIdx < 0) return;
  if (event.type === "end") {
    if (event.utteranceIdx == null || event.utteranceIdx === state.utteranceIdx) state.endedAt = now;
    return;
  }
  // A final for this utterance (or a later one) means its words are now in the transcript.
  if (event.utteranceIdx == null || event.utteranceIdx >= state.utteranceIdx) {
    state.utteranceIdx = -1;
    state.startedAt = 0;
    state.endedAt = 0;
  }
}

/**
 * True while the speaker is talking, or has just stopped and the transcript for that
 * speech has not arrived yet. Bounded both ways so a lost event can never stall a turn.
 */
export function providerSpeechHolding(
  state: ProviderSpeechState,
  now: number,
  options: { finalGraceMs: number; maxHoldMs: number },
): boolean {
  if (state.utteranceIdx < 0) return false;
  if (state.endedAt > 0) return now - state.endedAt < options.finalGraceMs;
  return now - state.startedAt < options.maxHoldMs;
}
