"use client";

import { createContext, useContext, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { applyTheme, readVisitorTheme, saveVisitorTheme, THEME_STORAGE_KEY, type ColorScheme, type ThemePreference } from "@/lib/theme";

type SaveStatus = "idle" | "saving" | "saved" | "error";
const ThemeContext = createContext<{ signedIn: boolean; serverTheme: ThemePreference | null; status: SaveStatus; select: (theme: ColorScheme) => void }>({ signedIn: false, serverTheme: null, status: "idle", select: applyTheme });
export const useThemePreference = () => useContext(ThemeContext);

export function ThemeProvider({ accountId, accountTheme, children }: { accountId: string | null; accountTheme: ThemePreference | null; children: React.ReactNode }) {
  const [status, setStatus] = useState<SaveStatus>("idle");
  const currentActor = useRef(accountId);
  const confirmed = useRef(accountTheme ?? "system");
  const revision = useRef(0);
  const pending = useRef(false);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const router = useRouter();

  useLayoutEffect(() => {
    currentActor.current = accountId;
    if (accountId) {
      if (!pending.current) {
        confirmed.current = accountTheme ?? "system";
        applyTheme(confirmed.current);
      }
      return () => { currentActor.current = null; };
    }

    const syncVisitorTheme = () => applyTheme(readVisitorTheme());
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea === localStorage && (event.key === THEME_STORAGE_KEY || event.key === null)) syncVisitorTheme();
    };
    syncVisitorTheme();
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [accountId, accountTheme]);

  function select(theme: ColorScheme) {
    if (document.documentElement.dataset.themePreference === theme) return;
    applyTheme(theme);
    if (!accountId) {
      saveVisitorTheme(theme);
      return;
    }
    const actor = accountId;
    const version = ++revision.current;
    pending.current = true;
    setStatus("saving");
    // Serialize rapid selections. Each write is bound to the authenticated actor.
    queue.current = queue.current.then(async () => {
      if (currentActor.current !== actor) return;
      try {
        const response = await fetch("/api/workspace/preferences", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expectedUserId: actor, theme }),
        });
        if (!response.ok) {
          if (response.status === 401 || response.status === 403) router.refresh();
          throw new Error("Preference save failed");
        }
        confirmed.current = theme;
        if (revision.current === version && currentActor.current === actor) {
          pending.current = false;
          setStatus("saved");
        }
      } catch {
        if (revision.current === version && currentActor.current === actor) {
          pending.current = false;
          applyTheme(confirmed.current);
          setStatus("error");
        }
      }
    });
  }

  return <ThemeContext.Provider value={{ signedIn: Boolean(accountId), serverTheme: accountTheme, status, select }}>{children}</ThemeContext.Provider>;
}
