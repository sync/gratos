// "On this page": a page's h2 and h3 headings. The one being read is marked (aria-current), from
// the headings that have scrolled past the top of the window.
import { useEffect, useState } from "react";

export interface TocHeading {
  readonly id: string;
  readonly depth: number;
  readonly text: string;
  readonly anchor: string;
}

/** The anchor of the last heading above a line just under the header, or the first heading. */
const currentAnchor = (anchors: ReadonlyArray<string>): string | undefined => {
  let current = anchors[0];
  for (const anchor of anchors) {
    const element = document.getElementById(anchor);
    if (element !== null && element.getBoundingClientRect().top <= 120) {
      current = anchor;
    }
  }
  return current;
};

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
    </nav>
  );
}
