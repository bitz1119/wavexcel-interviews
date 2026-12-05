export const LANGUAGES = [
  { value: "en", label: "English" },
  { value: "hi", label: "Hindi (हिन्दी)" },
  { value: "es", label: "Spanish" },
  { value: "fr", label: "French" },
] as const;

/**
 * Language options for an interview. Chinese is no longer offered for new interviews,
 * but an existing interview set to Chinese still shows (and keeps) that value.
 */
export function interviewLanguageOptions(current?: string | null): { value: string; label: string }[] {
  const options: { value: string; label: string }[] = [...LANGUAGES];
  if (current === "zh") options.push({ value: "zh", label: "Chinese (中文)" });
  return options;
}

export const AI_TONES = [
  { value: "CASUAL", label: "Casual" },
  { value: "PROFESSIONAL", label: "Professional" },
  { value: "FORMAL", label: "Formal" },
  { value: "FRIENDLY", label: "Friendly" },
] as const;

export const FOLLOW_UP_DEPTHS = [
  { value: "LIGHT", label: "Light", description: "no follow-up" },
  { value: "MODERATE", label: "Moderate", description: "1-2 follow-ups" },
  { value: "DEEP", label: "Deep", description: "3-5 follow-ups" },
] as const;
