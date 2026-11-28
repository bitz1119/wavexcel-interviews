import type { AppLocale } from "@/components/app-locale-provider";

export function intlLocale(locale: AppLocale): string {
  if (locale === "hi") return "hi-IN";
  if (locale === "zh") return "zh-CN";
  return "en-IN";
}

export function formatPortalDate(iso: string | null | undefined, locale: AppLocale): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(intlLocale(locale), {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

export function formatScore(score: number | null | undefined): string | null {
  if (score == null || !Number.isFinite(score)) return null;
  return (Math.round(score * 10) / 10).toFixed(1).replace(/\.0$/, "");
}

export function durationMinutes(seconds: number | null | undefined): number | null {
  if (seconds == null || seconds <= 0) return null;
  return Math.max(1, Math.round(seconds / 60));
}

/** Interview language shown in its own script. */
export function interviewLanguageLabel(language: string): string {
  const key = language.trim().toLowerCase();
  if (key.startsWith("hi")) return "हिन्दी";
  if (key.startsWith("zh")) return "中文";
  if (key.startsWith("es")) return "Español";
  if (key.startsWith("fr")) return "Français";
  return "English";
}
