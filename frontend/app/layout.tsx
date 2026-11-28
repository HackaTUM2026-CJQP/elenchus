import type { Metadata } from "next";
import { Geist_Mono, IBM_Plex_Sans } from "next/font/google";

import "./globals.css";

import { SiteHeader } from "@/components/site-header";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";

import { cn } from "@/lib/utils";

// IBM Plex Sans: an engineering-school sans with real tabular figures for
// the statistics.
const plexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-sans",
});

const fontMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
});

export const metadata: Metadata = {
  title: {
    default: "Lecturer Dashboard · TUM Live Active Recall",
    template: "%s · TUM Live Active Recall",
  },
  description:
    "Inspect, verify and curate the active-recall questions of your TUM Live lectures and see anonymous student analytics.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={cn(
        "antialiased",
        fontMono.variable,
        "font-sans",
        plexSans.variable,
      )}
    >
      <body className="min-h-svh">
        <ThemeProvider>
          <SiteHeader />
          <main className="mx-auto w-full max-w-312 px-4 py-6 sm:px-6 sm:py-10 lg:px-8">
            {children}
          </main>
          <Toaster richColors closeButton />
        </ThemeProvider>
      </body>
    </html>
  );
}
