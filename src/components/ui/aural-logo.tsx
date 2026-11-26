import { useId } from "react";

interface AuralLogoProps {
  size?: number;
  className?: string;
}

const BAR_W = 20;
const BAR_RX = 10;

// WaveXcel mark: a sound wave rising to a peak, in the brand indigo → orchid gradient.
const bars = [
  { x: 50, y: 100, h: 56 },
  { x: 84, y: 58, h: 140 },
  { x: 118, y: 78, h: 100 },
  { x: 152, y: 68, h: 120 },
  { x: 186, y: 104, h: 48 },
];

/** Brand logo. The component keeps its original name so existing imports keep working. */
export function AuralLogo({ size = 32, className }: AuralLogoProps) {
  const gradientId = `wx-logo-${useId().replace(/:/g, "")}`;
  return (
    <svg
      viewBox="0 0 256 256"
      width={size}
      height={size}
      className={className}
      role="img"
      aria-label="WaveXcel logo"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="hsl(var(--primary))" />
          <stop offset="100%" stopColor="#DF7AFE" />
        </linearGradient>
      </defs>
      {bars.map((bar, i) => (
        <rect
          key={i}
          x={bar.x}
          y={bar.y}
          width={BAR_W}
          height={bar.h}
          rx={BAR_RX}
          fill={`url(#${gradientId})`}
        />
      ))}
    </svg>
  );
}

export { AuralLogo as WaveXcelLogo };
