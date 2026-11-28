import type { Metadata } from "next";
import {
  DM_Sans,
  Figtree,
  Geist,
  Geist_Mono,
  Inter,
  Outfit,
  Public_Sans,
} from "next/font/google";
import { cookies } from "next/headers";

import "./globals.css";

import { AppSidebar } from "@/components/shell/app-sidebar";
import { TopBar } from "@/components/shell/top-bar";
import { ThemeProvider } from "@/components/theme-provider";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

import { DEFAULT_TYPEFACE, TYPEFACE_SCRIPT } from "@/lib/typefaces";
import { cn } from "@/lib/utils";

// Public Sans, the default: the US government's open sans for interfaces,
// plain and legible, with tabular figures for the statistics.
const publicSans = Public_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-public-sans",
});

// TEMPORARY: the alternatives of the typeface switcher. They are not
// preloaded, so they only download once someone picks them. Remove them with
// components/font-switcher.tsx once a typeface is chosen.
const geist = Geist({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-geist",
  preload: false,
});
const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-inter",
  preload: false,
});
const dmSans = DM_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-dm-sans",
  preload: false,
});
const figtree = Figtree({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-figtree",
  preload: false,
});
const outfit = Outfit({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-outfit",
  preload: false,
});

const fontMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
});

export const metadata: Metadata = {
  title: {
    default: "Lecturer dashboard | TUM Live Active Recall",
    template: "%s | TUM Live Active Recall",
  },
  description:
    "Inspect, verify and curate the active-recall questions of your TUM Live lectures and see anonymous student analytics.",
};

/** The shadcn sidebar remembers whether it was collapsed in this cookie. */
const SIDEBAR_COOKIE = "sidebar_state";

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const sidebarOpen = (await cookies()).get(SIDEBAR_COOKIE)?.value !== "false";

  return (
    <html
      lang="en"
      data-font={DEFAULT_TYPEFACE}
      suppressHydrationWarning
      className={cn(
        "antialiased",
        fontMono.variable,
        publicSans.variable,
        geist.variable,
        inter.variable,
        dmSans.variable,
        figtree.variable,
        outfit.variable,
        "font-sans",
      )}
    >
      <head>
        {/* TEMPORARY: applies the stored typeface before the first paint. */}
        <script dangerouslySetInnerHTML={{ __html: TYPEFACE_SCRIPT }} />
      </head>
      <body>
        <ThemeProvider>
          <TooltipProvider>
            <SidebarProvider defaultOpen={sidebarOpen}>
              <AppSidebar />
              <SidebarInset className="min-w-0">
                <TopBar />
                <div className="@container/main flex-1">
                  <div className="mx-auto w-full max-w-300 px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
                    {children}
                  </div>
                </div>
              </SidebarInset>
            </SidebarProvider>
          </TooltipProvider>
          <Toaster richColors closeButton />
        </ThemeProvider>
      </body>
    </html>
  );
}
