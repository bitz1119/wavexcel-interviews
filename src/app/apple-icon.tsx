import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

// WaveXcel mark: gradient tile with a sound-wave "W" (see components/ui/aural-logo.tsx).
export default function AppleIcon() {
  return new ImageResponse(
    (
      <svg width="180" height="180" viewBox="0 0 64 64">
        <defs>
          <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#4A56FF" />
            <stop offset="0.55" stopColor="#7B61FF" />
            <stop offset="1" stopColor="#DF7AFE" />
          </linearGradient>
        </defs>
        <rect x="0" y="0" width="64" height="64" rx="14" fill="url(#g)" />
        <polyline points="13,22 22,44 32,28 42,44 51,22" fill="none" stroke="#fff" strokeWidth="6.5" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="51" cy="13" r="3" fill="#fff" />
      </svg>
    ),
    { ...size }
  );
}
