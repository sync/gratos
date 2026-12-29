// Light or dark, with no flash of the wrong theme.
//
// - The choice (light, dark or system) is stored in localStorage ("gratos-theme"); every access is
//   in a try/catch, since storage can be missing or blocked. With none stored, it is system.
// - themeScript runs inline in <head>, before the body is parsed: it sets the root's
//   data-theme-choice (the choice) and data-theme (light or dark, the one the stylesheet reads),
//   so the first paint already has the right theme. It then keeps data-theme in step: with system
//   chosen, it follows prefers-color-scheme as it changes, and it re-applies whenever the control
//   announces a new choice (the "gratos-theme" event).
// - ThemeButton switches to the other theme. When that is the system's own, it stores system rather
//   than the theme, so the site follows the system again.
import { useSyncExternalStore } from "react";

export const THEME_KEY = "gratos-theme";
const THEME_EVENT = "gratos-theme";

type Theme = "light" | "dark";
type ThemeChoice = Theme | "system";

/**
 * The boot script, inlined in <head>. Self-contained (it is serialized with toString), and
 * written for any browser: no syntax a minifier would have to lower.
 */
function themeBoot(key: string, event: string): void {
  const root = document.documentElement;
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const apply = (): void => {
    let choice = root.dataset["themeChoice"];
    if (choice !== "light" && choice !== "dark") {
      choice = "system";
    }
    const theme = choice === "system" ? (media.matches ? "dark" : "light") : choice;
    root.dataset["themeChoice"] = choice;
    root.dataset["theme"] = theme;
    root.style.colorScheme = theme;
  };
  try {
    root.dataset["themeChoice"] = window.localStorage.getItem(key) ?? "system";
  } catch {
    root.dataset["themeChoice"] = "system";
  }
  apply();
  media.addEventListener("change", apply);
  window.addEventListener(event, apply);
}

/** The inline script for <head>. */
export const themeScript = `(${themeBoot.toString()})(${JSON.stringify(THEME_KEY)}, ${JSON.stringify(THEME_EVENT)});`;

const DARK = "(prefers-color-scheme: dark)";

// The boot script's listeners run first (they were added first), so data-theme is already the new
// theme when these are called.
const subscribe = (onChange: () => void) => {
  const media = window.matchMedia(DARK);
  window.addEventListener(THEME_EVENT, onChange);
  media.addEventListener("change", onChange);
  return () => {
    window.removeEventListener(THEME_EVENT, onChange);
    media.removeEventListener("change", onChange);
  };
};

const currentTheme = (): Theme =>
  document.documentElement.dataset["theme"] === "dark" ? "dark" : "light";

/** Stores and applies a choice. */
const chooseTheme = (choice: ThemeChoice) => {
  try {
    window.localStorage.setItem(THEME_KEY, choice);
  } catch {
    // Not stored: the choice still holds until the page is left.
  }
  document.documentElement.dataset["themeChoice"] = choice;
  window.dispatchEvent(new Event(THEME_EVENT));
};

/** The header's theme button. Both icons are rendered, and the stylesheet shows the theme's. */
export function ThemeButton() {
  // The server doesn't know the theme: the button names the other one once the page has hydrated.
  const theme = useSyncExternalStore(subscribe, currentTheme, () => undefined);
  const other = theme === "dark" ? "light" : "dark";
  const label = theme === undefined ? "Switch theme" : `Switch to ${other} theme`;
  return (
    <button
      type="button"
      className="icon-button theme-button"
      aria-label={label}
      title={label}
      onClick={() => {
        const system = window.matchMedia(DARK).matches ? "dark" : "light";
        chooseTheme(other === system ? "system" : other);
      }}
    >
      <svg
        viewBox="0 0 20 20"
        width="18"
        height="18"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <g className="theme-light">
          <circle cx="10" cy="10" r="3.5" />
          <path d="M10 2v1.75M10 16.25V18M2 10h1.75M16.25 10H18M4.34 4.34l1.24 1.24M14.42 14.42l1.24 1.24M4.34 15.66l1.24-1.24M14.42 5.58l1.24-1.24" />
        </g>
        <path className="theme-dark" d="M16.5 12.25A7 7 0 0 1 7.75 3.5a7 7 0 1 0 8.75 8.75Z" />
      </svg>
    </button>
  );
}
