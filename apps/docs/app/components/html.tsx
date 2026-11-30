// HTML from the content index (a page's body, a highlighted sample), rendered as it is. React 19
// sets an element's innerHTML again on every render whose dangerouslySetInnerHTML is a new object,
// even with the same string, so a re-render after hydration (a deferred payload, say) would
// replace the server's DOM. Memoized on its string, the element keeps the nodes it hydrated.
//
// A page's links are plain anchors, so Prose routes a click on one through React Router, as a
// <Link> would: a cross-page link runs the route's clientLoader (one /graphql request), not a
// document request. The browser keeps the click when it is not an ordinary one: a modified or
// non-primary click, a link with a target or a download, another origin, or a fragment of the
// current page.
//
// Prose also runs the controls the content pipeline writes into a page (scripts/content.ts), by
// delegation, since the HTML is not React's: a sample's tabs (the WAI-ARIA tabs pattern: a click
// or Enter selects a tab, the arrow keys, Home and End move between them and select) and every
// copy button. The tabs change the DOM in place, which is safe: the memoized element never sets
// its HTML again.
import { memo, useCallback, useMemo } from "react";
import type { KeyboardEvent, MouseEvent } from "react";
import { useNavigate } from "react-router";

/** Says `message` to assistive technology, through the root's live region. */
export const announce = (message: string) => {
  const region = document.getElementById("announcer");
  if (region !== null) {
    region.textContent = "";
    // A new text node after a clear, so the same message is announced again.
    window.setTimeout(() => {
      region.textContent = message;
    }, 50);
  }
};

/**
 * Says on `button` for a moment whether a copy worked, and to assistive technology. The text shown
 * is the button's `[data-label]` child's when it has one (a button with an icon), else its own.
 */
export const showCopied = (button: HTMLElement, copied: boolean, label: string) => {
  const text = button.querySelector<HTMLElement>("[data-label]") ?? button;
  button.dataset["copied"] = String(copied);
  text.textContent = copied ? "Copied" : "Copy failed";
  announce(copied ? "Copied to the clipboard." : "Nothing was copied.");
  window.setTimeout(() => {
    delete button.dataset["copied"];
    text.textContent = label;
  }, 2000);
};

/**
 * Whether `write` wrote to the clipboard: false when it failed, or when there is no clipboard API
 * (only a secure origin has one; a plain-HTTP origin does not). `write` starts at once, within the
 * caller's user gesture.
 */
const written = async (write: (clipboard: Clipboard) => Promise<void>): Promise<boolean> => {
  if (!("clipboard" in navigator)) {
    return false;
  }
  const { clipboard } = navigator;
  return new Promise<void>((resolve) => {
    resolve(write(clipboard));
  }).then(
    () => true,
    () => false,
  );
};

/** Copies `text`, then says so on `button` (showCopied). */
export const copyText = async (text: string, button: HTMLElement, label: string) => {
  showCopied(button, await written(async (clipboard) => clipboard.writeText(text)), label);
};

/**
 * Copies a text that is still on its way (a fetch's), then says so on `button`. The write starts
 * within the click, with a ClipboardItem whose text is the promise: Safari rejects a write started
 * after the click's user gesture. Without ClipboardItem, the text is written once it arrives. A
 * text that fails to arrive copies nothing.
 */
export const copyLater = async (text: Promise<string>, button: HTMLElement, label: string) => {
  const blob = text.then((value) => new Blob([value], { type: "text/plain" }));
  // The clipboard reports a failed text; this keeps it from also being an unhandled rejection.
  blob.catch(() => undefined);
  const copied = await written(async (clipboard) =>
    typeof ClipboardItem === "function"
      ? clipboard.write([new ClipboardItem({ "text/plain": blob })])
      : clipboard.writeText(await text),
  );
  showCopied(button, copied, label);
};

/** Selects `tab` in its sample: its panel shows, and the caption names its file. */
const selectTab = (tab: HTMLElement, focus: boolean) => {
  const sample = tab.closest(".code-sample");
  if (sample === null) {
    return;
  }
  for (const other of sample.querySelectorAll<HTMLElement>('[role="tab"]')) {
    const selected = other === tab;
    other.setAttribute("aria-selected", String(selected));
    other.tabIndex = selected ? 0 : -1;
    const panel = document.getElementById(other.getAttribute("aria-controls") ?? "");
    if (panel !== null) {
      panel.hidden = !selected;
    }
  }
  const file = sample.querySelector(".code-file");
  if (file !== null) {
    file.textContent = tab.dataset["file"] ?? "";
  }
  if (focus) {
    tab.focus();
  }
};

/** The code a copy button copies: its block's, or its sample's shown tab's. */
const codeFor = (button: HTMLElement): string => {
  const figure = button.closest("figure");
  const panel =
    figure?.querySelector(".code-panel:not([hidden]) pre") ?? figure?.querySelector("pre");
  return panel?.textContent ?? "";
};

/** The tab a key moves to from `tab`, if the key moves. */
const tabFor = (tab: HTMLElement, key: string): HTMLElement | undefined => {
  const tabs = [
    ...(tab.closest('[role="tablist"]')?.querySelectorAll<HTMLElement>('[role="tab"]') ?? []),
  ];
  const index = tabs.indexOf(tab);
  switch (key) {
    case "ArrowRight":
      return tabs[(index + 1) % tabs.length];
    case "ArrowLeft":
      return tabs[(index - 1 + tabs.length) % tabs.length];
    case "Home":
      return tabs[0];
    case "End":
      return tabs.at(-1);
    default:
      return undefined;
  }
};

/** The path, query and fragment React Router should navigate to, or undefined to let the browser. */
export const clientHref = (
  event: {
    readonly defaultPrevented: boolean;
    readonly button: number;
    readonly metaKey: boolean;
    readonly altKey: boolean;
    readonly ctrlKey: boolean;
    readonly shiftKey: boolean;
  },
  anchor: {
    readonly href: string;
    readonly target: string;
    readonly hasAttribute: (name: string) => boolean;
    readonly getAttribute: (name: string) => string | null;
  },
  current: { readonly origin: string; readonly pathname: string; readonly search: string },
): string | undefined => {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.altKey ||
    event.ctrlKey ||
    event.shiftKey
  ) {
    return undefined;
  }
  if ((anchor.target !== "" && anchor.target !== "_self") || anchor.hasAttribute("download")) {
    return undefined;
  }
  if (anchor.getAttribute("href")?.startsWith("#") ?? true) {
    return undefined;
  }
  const url = new URL(anchor.href);
  if (url.origin !== current.origin) {
    return undefined;
  }
  if (url.hash !== "" && url.pathname === current.pathname && url.search === current.search) {
    return undefined;
  }
  return `${url.pathname}${url.search}${url.hash}`;
};

export const Html = memo(function Html({
  html,
  className,
  onClick,
  onKeyDown,
}: {
  readonly html: string;
  readonly className?: string | undefined;
  readonly onClick?: ((event: MouseEvent<HTMLDivElement>) => void) | undefined;
  readonly onKeyDown?: ((event: KeyboardEvent<HTMLDivElement>) => void) | undefined;
}) {
  const inner = useMemo(() => ({ __html: html }), [html]);
  // The links and buttons inside are focusable, and handle the keyboard themselves (Enter on one
  // fires this click); onKeyDown adds the tabs' arrow keys.
  return (
    <div
      className={className}
      onClick={onClick}
      onKeyDown={onKeyDown}
      dangerouslySetInnerHTML={inner}
    />
  );
});

/** A page's body: its HTML, with its links routed through React Router (see the top). */
export function Prose({ html }: { readonly html: string }) {
  const navigate = useNavigate();
  const onClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      // The control or link the click is in, if it is in one.
      const path = event.nativeEvent.composedPath();
      const within = <E extends HTMLElement>(selector: string): E | undefined =>
        [...event.currentTarget.querySelectorAll<E>(selector)].find((element) =>
          path.includes(element),
        );
      const tab = within('.code-sample [role="tab"]');
      if (tab !== undefined) {
        selectTab(tab, false);
        return;
      }
      const copy = within("[data-copy]");
      if (copy !== undefined) {
        void copyText(codeFor(copy), copy, "Copy");
        return;
      }
      const anchor = [...event.currentTarget.querySelectorAll<HTMLAnchorElement>("a[href]")].find(
        (link) => path.includes(link),
      );
      if (anchor === undefined) {
        return;
      }
      const to = clientHref(event, anchor, window.location);
      if (to !== undefined) {
        event.preventDefault();
        void navigate(to);
      }
    },
    [navigate],
  );
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    const target = [
      ...event.currentTarget.querySelectorAll<HTMLElement>('.code-sample [role="tab"]'),
    ].find((tab) => tab === event.target);
    if (target === undefined) {
      return;
    }
    const next = tabFor(target, event.key);
    if (next !== undefined) {
      event.preventDefault();
      selectTab(next, true);
    }
  }, []);
  return <Html className="prose" html={html} onClick={onClick} onKeyDown={onKeyDown} />;
}
