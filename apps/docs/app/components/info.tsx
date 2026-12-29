// What a reader may want to know about a control, one click away from it: an info button beside the
// control's label, and a popover by it. The browser's own popover (the popover attribute), so it
// works without JavaScript, closes on Escape and on a click outside, and gives the focus back.
import type { ReactNode } from "react";

export function Info({
  id,
  label,
  children,
}: {
  readonly id: string;
  /** The button's name: what the popover says. */
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <>
      <button
        type="button"
        className="icon-button"
        popoverTarget={id}
        aria-label={label}
        title={label}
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
        >
          <circle cx="10" cy="10" r="7" />
          <path d="M10 9.25v4M10 6.5v.01" />
        </svg>
      </button>
      <div id={id} popover="auto" className="info">
        {children}
      </div>
    </>
  );
}
