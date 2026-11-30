// Light, Dark or System, with no flash of the wrong theme.
//
// - The choice is stored in localStorage ("gratos-theme"); every access is in a try/catch, since
//   storage can be missing or blocked. With none stored, the choice is System.
// - themeScript runs inline in <head>, before the body is parsed: it sets the root's
//   data-theme-choice (the choice) and data-theme (light or dark, the one the stylesheet reads),
//   so the first paint already has the right theme. It then keeps data-theme in step: with System
//   chosen, it follows prefers-color-scheme as it changes, and it re-applies whenever the control
//   announces a new choice (the "gratos-theme" event).
// - ThemeControl is three radio buttons: a native radio group, so Tab reaches the checked one and
//   the arrow keys move the choice.
import { useCallback, useSyncExternalStore } from "react";
import type { ReactNode } from "react";

export const THEME_KEY = "gratos-theme";
const THEME_EVENT = "gratos-theme";

const CHOICES = ["light", "dark", "system"] as const;
export type ThemeChoice = (typeof CHOICES)[number];

const isChoice = (value: unknown): value is ThemeChoice =>
  typeof value === "string" && (CHOICES as ReadonlyArray<string>).includes(value);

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

const subscribe = (onChange: () => void) => {
  window.addEventListener(THEME_EVENT, onChange);
  return () => {
    window.removeEventListener(THEME_EVENT, onChange);
  };
};

const currentChoice = (): ThemeChoice => {
  const choice = document.documentElement.dataset["themeChoice"];
  return isChoice(choice) ? choice : "system";
};

/** Stores and applies a choice. */
export const chooseTheme = (choice: ThemeChoice) => {
  try {
    window.localStorage.setItem(THEME_KEY, choice);
  } catch {
    // Not stored: the choice still holds until the page is left.
  }
  document.documentElement.dataset["themeChoice"] = choice;
  window.dispatchEvent(new Event(THEME_EVENT));
};

const ICONS: Record<ThemeChoice, ReactNode> = {
  light: (
    <>
      <circle cx="10" cy="10" r="3.5" />
      <path d="M10 2v1.75M10 16.25V18M2 10h1.75M16.25 10H18M4.34 4.34l1.24 1.24M14.42 14.42l1.24 1.24M4.34 15.66l1.24-1.24M14.42 5.58l1.24-1.24" />
    </>
  ),
  dark: <path d="M16.5 12.25A7 7 0 0 1 7.75 3.5a7 7 0 1 0 8.75 8.75Z" />,
  system: (
    <>
      <rect x="2.75" y="3.75" width="14.5" height="10" rx="1.5" />
      <path d="M7 16.75h6" />
    </>
  ),
};

const LABELS: Record<ThemeChoice, string> = { light: "Light", dark: "Dark", system: "System" };

export function ThemeControl() {
  // The server renders System; the hydrated page reads the choice the boot script applied.
  const choice = useSyncExternalStore(subscribe, currentChoice, () => "system" as const);
  const onChange = useCallback((next: ThemeChoice) => {
    chooseTheme(next);
  }, []);
  return (
    <fieldset className="theme-control">
      <legend className="visually-hidden">Theme</legend>
      {CHOICES.map((value) => (
        <label key={value} className="theme-option" title={LABELS[value]}>
          <input
            type="radio"
            name="theme"
            value={value}
            checked={choice === value}
            onChange={() => {
              onChange(value);
            }}
          />
          <svg
            viewBox="0 0 20 20"
            width="16"
            height="16"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {ICONS[value]}
          </svg>
          <span className="visually-hidden">{LABELS[value]}</span>
        </label>
      ))}
    </fieldset>
  );
}
