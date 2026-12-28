// The page's boot script, inlined beside the theme's (app/components/shell.tsx's BootScripts), so it
// runs before the page paints (docs/plan.html "A compile playground", P5):
// - "Skip to content" moves focus to #content without changing the address: as a plain link it
//   would replace the compile playground's `#code=…` with `#content`, and a reload would lose the
//   code. A listener on `document` handles it (the link does not exist yet when this runs), from
//   first paint, on every page; a click with a modifier key, or not the main button, is the
//   browser's. Without JavaScript the link is the plain link it always was.
// - On the compile route (/compile), an address with `#code=…` marks the document: the stylesheet then
//   hides the example the server rendered (its source and files) until the editor, once mounted,
//   puts the link's code in and drops the mark (app/routes/compile.tsx). If the page has not
//   hydrated after BOOT_TIMEOUT_MS (its scripts failed to load), the mark goes, and the example
//   shows rather than nothing.

/** The document's mark (`data-compile-pending`) while a link's code waits for the editor. */
export const COMPILE_PENDING = "compilePending";

/** How long the mark may wait for the editor. */
const BOOT_TIMEOUT_MS = 10_000;

/** Self-contained: it is serialized with toString, and runs before anything else. */
function pageBoot(pending: string, timeoutMs: number) {
  const root = document.documentElement;
  document.addEventListener("click", (event) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    const link = document.querySelector("a.skip-link");
    const content = document.getElementById("content");
    if (link === null || content === null || !event.composedPath().includes(link)) {
      return;
    }
    event.preventDefault();
    content.focus();
  });
  // As React Router matches it: percent-encoded, in any case, with extra slashes.
  let path = location.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    // Not an address of any route.
  }
  if (/^\/+compile\/*$/i.test(path) && /(?:^#|&)code=/.test(location.hash)) {
    root.dataset[pending] = "";
    setTimeout(() => {
      delete root.dataset[pending];
    }, timeoutMs);
  }
}

export const bootScript = `(${pageBoot.toString()})(${JSON.stringify(COMPILE_PENDING)}, ${String(BOOT_TIMEOUT_MS)});`;
