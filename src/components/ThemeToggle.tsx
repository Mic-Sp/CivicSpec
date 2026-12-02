"use client";

import { useId, useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";

import { THEME_CHANGE_EVENT, type ColorScheme } from "@/lib/theme";
import { useThemePreference } from "@/components/ThemeProvider";

function subscribe(onChange: () => void) {
  window.addEventListener(THEME_CHANGE_EVENT, onChange);
  return () => window.removeEventListener(THEME_CHANGE_EVENT, onChange);
}

function getSnapshot(): ColorScheme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

const choices = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
] as const;

const saveMessages = {
  idle: "",
  saving: "Saving appearance…",
  saved: "Appearance saved.",
  error: "Couldn’t save appearance. Your saved choice was restored. Try again.",
} as const;

export function ThemeToggle({ label = "Appearance", showStatus = true }: { label?: string; showStatus?: boolean }) {
  const preference = useThemePreference();
  const theme = useSyncExternalStore<ColorScheme | null>(
    subscribe, getSnapshot, () => preference.serverTheme === "system" ? null : preference.serverTheme,
  );
  const name = useId();

  return (
    <fieldset className="theme-toggle">
      <legend>{label}</legend>
      <div className="theme-options">
        {choices.map(({ value, label, icon: Icon }) => (
          <label className="theme-choice" data-theme-choice={value} key={value}>
            <input
              type="radio"
              name={name}
              value={value}
              checked={theme === value}
              onClick={() => { if (theme === value) preference.select(value); }}
              onChange={() => preference.select(value)}
              onKeyDown={event => {
                if (event.key === " " && theme === value) preference.select(value);
              }}
            />
            <Icon size={18} aria-hidden="true" />
            <span>{label}</span>
          </label>
        ))}
      </div>
      {preference.signedIn && showStatus && <p className="theme-save-status" role={preference.status === "error" ? "alert" : "status"}>
        {saveMessages[preference.status]}
      </p>}
    </fieldset>
  );
}
