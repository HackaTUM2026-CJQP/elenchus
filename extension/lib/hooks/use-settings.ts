import { useEffect, useState } from "react";

import { getSettings, watchSettings, type Settings } from "@/lib/settings";

/**
 * The current settings, updated live when they change anywhere in the
 * extension. Null until they are loaded from storage.
 */
export function useSettings(): Settings | null {
  const [settings, setSettings] = useState<Settings | null>(null);

  useEffect(() => {
    let active = true;
    const unwatch = watchSettings((next) => setSettings(next));
    getSettings().then(
      (loaded) => {
        if (active) {
          setSettings((current) => current ?? loaded);
        }
      },
      (error: unknown) => console.error("Could not load settings:", error),
    );
    return () => {
      active = false;
      unwatch();
    };
  }, []);

  return settings;
}
