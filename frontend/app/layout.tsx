import type { Metadata } from "next";
import { Geist_Mono, Public_Sans } from "next/font/google";

import "./globals.css";

import { TopNav } from "@/components/shell/top-nav";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";

import { cn } from "@/lib/utils";

// Public Sans, like the extension's quiz: plain and legible, with tabular
// figures for the statistics.
const fontSans = Public_Sans({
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
        fontSans.variable,
        "font-sans",
      )}
    >
      <body className="min-h-svh">
        <ThemeProvider>
          <TopNav />
          <main className="mx-auto w-full max-w-312 px-4 py-6 sm:px-6 sm:py-10 lg:px-8">
            {children}
          </main>
          <Toaster richColors closeButton />
        </ThemeProvider>
      </body>
    </html>
  );
}
