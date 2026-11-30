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
import { memo, useCallback, useMemo } from "react";
import type { MouseEvent } from "react";
import { useNavigate } from "react-router";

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
}: {
  readonly html: string;
  readonly className?: string | undefined;
  readonly onClick?: ((event: MouseEvent<HTMLDivElement>) => void) | undefined;
}) {
  const inner = useMemo(() => ({ __html: html }), [html]);
  // The links inside are focusable anchors, which handle the keyboard themselves: Enter on one
  // fires this click.
  return <div className={className} onClick={onClick} dangerouslySetInnerHTML={inner} />;
});

/** A page's body: its HTML, with its links routed through React Router (see the top). */
export function Prose({ html }: { readonly html: string }) {
  const navigate = useNavigate();
  const onClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      // The link the click is in, if it is in one.
      const path = event.nativeEvent.composedPath();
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
  return <Html className="prose" html={html} onClick={onClick} />;
}
