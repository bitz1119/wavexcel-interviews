"use client";

import {
  APP_LOCALE_LABELS,
  APP_LOCALES,
  useAppLocale,
} from "@/components/app-locale-provider";
import { cn } from "@/lib/utils";

export function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
  const { locale, setLocale, t } = useAppLocale();

  return (
    <div
      role="group"
      aria-label={t("common.language")}
      className={cn(
        "inline-flex items-center rounded-lg border bg-background p-1",
        compact && "scale-95",
      )}
    >
      {APP_LOCALES.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={locale === option}
          onClick={() => setLocale(option)}
          className={cn(
            "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
            locale === option
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {APP_LOCALE_LABELS[option]}
        </button>
      ))}
    </div>
  );
}
