import { useId } from "react";

import { cn } from "@/lib/utils";

interface AuralLogoProps {
  size?: number;
  className?: string;
}

/**
 * WaveXcel mark: a rounded indigo → orchid tile with a "W" drawn as a single
 * sound wave and a spark dot (voice + AI). Reads cleanly down to 16px.
 * The component keeps its original name so existing imports keep working.
 */
export function AuralLogo({ size = 32, className }: AuralLogoProps) {
  const gradientId = `wx-mark-${useId().replace(/:/g, "")}`;
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      className={className}
      role="img"
      aria-label="WaveXcel logo"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4A56FF" />
          <stop offset="0.55" stopColor="#7B61FF" />
          <stop offset="1" stopColor="#DF7AFE" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="16" fill={`url(#${gradientId})`} />
      <polyline
        points="13,22 22,44 32,28 42,44 51,22"
        fill="none"
        stroke="#fff"
        strokeWidth={size < 24 ? 7.5 : 6.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {size >= 24 && <circle cx="51" cy="13" r="3" fill="#fff" />}
    </svg>
  );
}

/** "WaveXcel" wordmark: bold italic with a gradient X (brand gradient kept from wavexcel.in). */
export function WaveXcelWordmark({ className }: { className?: string }) {
  return (
    <span className={cn("font-heading text-[17px] font-extrabold italic tracking-tight", className)}>
      Wave
      <span className="bg-gradient-to-br from-[#4A56FF] to-[#DF7AFE] bg-clip-text pr-[1px] text-transparent">
        X
      </span>
      cel
    </span>
  );
}

export { AuralLogo as WaveXcelLogo };
