import type { Metadata } from "next";
import { Geist_Mono, Public_Sans } from "next/font/google";
import { cookies } from "next/headers";

import "./globals.css";

import { AppSidebar } from "@/components/shell/app-sidebar";
import { TopBar } from "@/components/shell/top-bar";
import { ThemeProvider } from "@/components/theme-provider";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

import { cn } from "@/lib/utils";

// Public Sans: the US government's open sans for interfaces, plain and
// legible, with tabular figures for the statistics.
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
      suppressHydrationWarning
      className={cn(
        "antialiased",
        fontMono.variable,
        fontSans.variable,
        "font-sans",
      )}
    >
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
