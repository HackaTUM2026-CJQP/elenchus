import { ShieldCheck } from "lucide-react";

import { Button } from "@/components/ui/button";

import { useSettings } from "@/lib/hooks/use-settings";

import { LectureCard } from "./lecture-card";
import { SettingsCard } from "./settings-card";
import { useActiveTab } from "./use-active-tab";

export default function App() {
  const settings = useSettings();
  const { state: tab, refresh } = useActiveTab();

  return (
    <main className="flex w-[360px] flex-col gap-3 bg-background p-3 text-foreground">
      <header className="flex items-center gap-2">
        <img src="/icon/32.png" alt="" className="size-6" />
        <h1 className="text-base font-semibold">TUM Live Active Recall</h1>
      </header>

      <LectureCard tab={tab} settings={settings} onRefresh={refresh} />

      {settings ? <SettingsCard settings={settings} /> : null}

      <footer className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <ShieldCheck className="size-3.5 shrink-0" />
          Your progress stays in this browser.
        </span>
        <Button
          variant="link"
          size="xs"
          className="px-0 text-muted-foreground"
          onClick={() => {
            void browser.tabs.create({
              url: browser.runtime.getURL("/welcome.html"),
            });
            window.close();
          }}
        >
          How it works
        </Button>
      </footer>
    </main>
  );
}
