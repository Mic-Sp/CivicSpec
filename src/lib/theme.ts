export const THEME_STORAGE_KEY = "civicspec-theme";
export const THEME_CHANGE_EVENT = "civicspec-theme-change";
const colorSchemeQuery = "(prefers-color-scheme: dark)";

export type ColorScheme = "light" | "dark";
export type ThemePreference = ColorScheme | "system";

export function parseTheme(value: string | null | undefined): ThemePreference {
  return value === "light" || value === "dark" ? value : "system";
}

export function readVisitorTheme(): ThemePreference {
  try { return parseTheme(localStorage.getItem(THEME_STORAGE_KEY)); }
  catch { return "system"; }
}

export function saveVisitorTheme(theme: ColorScheme) {
  try { localStorage.setItem(THEME_STORAGE_KEY, theme); } catch { /* Storage may be blocked. */ }
}

export function applyTheme(preference: ThemePreference) {
  const { dataset } = document.documentElement;
  dataset.themePreference = preference;
  dataset.theme = preference === "system"
    ? (window.matchMedia(colorSchemeQuery).matches ? "dark" : "light")
    : preference;
  window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
}

// Static, trusted source only. Resolve the color scheme before the body paints.
// A separate preference value lets the media listener distinguish defaults from overrides.
export const themeInitializationScript = `(() => {
  const { dataset } = document.documentElement;
  let saved = dataset.theme;
  if (dataset.themeSource !== "account") {
    try { saved = localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)}); } catch {}
  }
  const media = window.matchMedia(${JSON.stringify(colorSchemeQuery)});
  const preferred = saved === "light" || saved === "dark" ? saved : "system";
  dataset.themePreference = preferred;
  dataset.theme = preferred === "system" ? (media.matches ? "dark" : "light") : preferred;
  media.addEventListener("change", event => {
    if (dataset.themePreference !== "system") return;
    dataset.theme = event.matches ? "dark" : "light";
    window.dispatchEvent(new Event(${JSON.stringify(THEME_CHANGE_EVENT)}));
  });
})();`;
