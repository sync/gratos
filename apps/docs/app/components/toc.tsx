// "On this page": a page's h2 and h3 headings. In the wide layout's right column, the one being
// read is marked (aria-current), from the headings that have scrolled past a line under the header:
// none until the first one has. Below the wide breakpoint, the same headings are a collapsible row
// under the page's title (TocDetails).
import { useEffect, useState } from "react";

export interface TocHeading {
  readonly id: string;
  readonly depth: number;
  readonly text: string;
  readonly anchor: string;
}

/** The anchor of the last heading above a line just under the header, if one is. */
const currentAnchor = (anchors: ReadonlyArray<string>): string | undefined => {
  let current: string | undefined;
  for (const anchor of anchors) {
    const element = document.getElementById(anchor);
    if (element !== null && element.getBoundingClientRect().top <= 120) {
      current = anchor;
    }
  }
  return current;
};

function TocList({
  headings,
  active,
}: {
  readonly headings: ReadonlyArray<TocHeading>;
  readonly active?: string | undefined;
}) {
  return (
    <ul>
      {headings.map((heading) => (
        <li key={heading.id} className={`toc-depth-${heading.depth}`}>
          <a
            href={`#${heading.anchor}`}
            aria-current={active === heading.anchor ? "location" : undefined}
          >
            {heading.text}
          </a>
        </li>
      ))}
    </ul>
  );
}

export function Toc({ headings }: { readonly headings: ReadonlyArray<TocHeading> }) {
  const [active, setActive] = useState<string | undefined>(undefined);
  useEffect(() => {
    const anchors = headings.map((heading) => heading.anchor);
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        setActive(currentAnchor(anchors));
      });
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", update);
    };
  }, [headings]);
  return (
    <nav className="toc" aria-label="On this page">
      <h2 className="toc-title">On this page</h2>
      <TocList headings={headings} active={active} />
    </nav>
  );
}

/** "On this page" as a row under the title, closed until opened: below the wide breakpoint. */
export function TocDetails({ headings }: { readonly headings: ReadonlyArray<TocHeading> }) {
  return (
    <details className="toc-inline">
      <summary>On this page</summary>
      <nav className="toc" aria-label="On this page">
        <TocList headings={headings} />
      </nav>
    </details>
  );
}
