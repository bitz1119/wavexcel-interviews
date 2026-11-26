import { Providers } from "@/components/providers";
import { Toaster } from "@/components/ui/toaster";
import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans, Poppins } from "next/font/google";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

// wavexcel.in typography: Plus Jakarta Sans for body text, Poppins for headings and buttons.
const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-body",
  fallback: ["system-ui", "-apple-system", "BlinkMacSystemFont", "Segoe UI", "sans-serif"],
});

const poppins = Poppins({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
  variable: "--font-heading",
});

const siteUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://wavexcel.in";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "WaveXcel Interviews - AI Mock Interviews for Colleges",
    template: "%s | WaveXcel",
  },
  description:
    "Affordable AI mock interviews for colleges and EdTechs. Pick a subject, share a link, and every student gets a voice or video interview with instant, rubric-based feedback.",
  keywords: [
    "AI mock interview",
    "mock interview for colleges",
    "campus placement preparation",
    "viva practice",
    "AI interview platform",
    "voice interview",
    "AI interviews",
    "interview platform",
    "structured interviews",
    "voice interviews",
    "video interviews",
    "AI voice interview",
    "automated interviews",
    "interview automation",
    "candidate assessment",
    "interview analytics",
  ],
  alternates: {
    canonical: siteUrl,
  },
  openGraph: {
    type: "website",
    locale: "en_IN",
    siteName: "WaveXcel",
    title: "WaveXcel Interviews - AI Mock Interviews for Colleges",
    description:
      "Affordable AI mock interviews for colleges and EdTechs. Pick a subject, share a link, and every student gets a voice or video interview with instant, rubric-based feedback.",
    url: siteUrl,
    images: [
      {
        url: `${siteUrl}/images/marketing/hero-screenshots.webp`,
        width: 1920,
        height: 960,
        alt: "WaveXcel AI Mock Interview Platform",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "WaveXcel Interviews - AI Mock Interviews for Colleges",
    description:
      "Affordable AI mock interviews for colleges and EdTechs. Pick a subject, share a link, and every student gets a voice or video interview with instant, rubric-based feedback.",
    images: [`${siteUrl}/images/marketing/hero-screenshots.webp`],
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning className={`${jakarta.variable} ${poppins.variable}`}>
      <body className={jakarta.className}>
        <Providers>
          {children}
          <Toaster />
        </Providers>
      </body>
    </html>
  );
}
