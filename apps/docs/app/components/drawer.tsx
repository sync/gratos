// The navigation drawer, below the desktop breakpoint: a modal <dialog> from the left edge, opened
// by the header's menu button. It holds the site's links, and a slot the docs routes portal their
// sidebar into (DocsLayout), so the drawer shows the same grouped navigation as the desktop
// sidebar.
//
// - Modal: showModal() makes the rest of the page inert, and Tab is kept inside (the last
//   control wraps to the first, and Shift+Tab the other way).
// - Escape closes it (the dialog's cancel), as do its close button and a click on the backdrop.
// - A navigation closes it as soon as it starts, and focus returns to the menu button.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { MouseEvent, ReactNode } from "react";
import { useLocation, useNavigation } from "react-router";

interface Drawer {
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
  /** Where DocsLayout portals its sidebar while the drawer is open. */
  readonly slot: HTMLElement | null;
  readonly setSlot: (slot: HTMLElement | null) => void;
}

const DrawerContext = createContext<Drawer>({
  open: false,
  setOpen: () => undefined,
  slot: null,
  setSlot: () => undefined,
});

export const useDrawer = () => useContext(DrawerContext);

export function DrawerProvider({ children }: { readonly children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const { pathname } = useLocation();
  const navigating = useNavigation().state !== "idle";
  // A navigation closes the drawer as soon as it starts, and its end does too: adjusted while
  // rendering, when either changes.
  const moment = `${pathname} ${String(navigating)}`;
  const [seen, setSeen] = useState(moment);
  if (seen !== moment) {
    setSeen(moment);
    setOpen(false);
  }
  const value = useMemo(() => ({ open, setOpen, slot, setSlot }), [open, slot]);
  return <DrawerContext.Provider value={value}>{children}</DrawerContext.Provider>;
}

export function MenuButton() {
  const { open, setOpen } = useDrawer();
  return (
    <button
      type="button"
      className="menu-button"
      aria-expanded={open}
      aria-controls="drawer"
      onClick={() => {
        setOpen(true);
      }}
    >
      <svg
        viewBox="0 0 20 20"
        width="20"
        height="20"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      >
        <path d="M3 5.5h14M3 10h14M3 14.5h9" />
      </svg>
      <span className="visually-hidden">Menu</span>
    </button>
  );
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/** The focusable controls inside `root` that are shown, in order: none in a closed group. */
const focusables = (root: HTMLElement): Array<HTMLElement> =>
  [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((element) => element.checkVisibility());

export function DrawerDialog({
  header,
  children,
}: {
  readonly header: ReactNode;
  readonly children: ReactNode;
}) {
  const { open, setOpen, setSlot } = useDrawer();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (element === null) {
      return;
    }
    if (open && !element.open) {
      element.showModal();
    } else if (!open && element.open) {
      element.close();
    }
  }, [open]);
  // A native listener: the sidebar is portalled in, and React would bubble its keys to
  // DocsLayout, its React parent, never to this dialog.
  useEffect(() => {
    const element = dialog.current;
    if (element === null) {
      return;
    }
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Tab") {
        return;
      }
      const controls = focusables(element);
      const first = controls[0];
      const last = controls.at(-1);
      if (first === undefined || last === undefined) {
        return;
      }
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !element.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !element.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    element.addEventListener("keydown", onKeyDown);
    return () => {
      element.removeEventListener("keydown", onKeyDown);
    };
  }, []);
  const onClick = useCallback(
    (event: MouseEvent<HTMLDialogElement>) => {
      // The dialog's own box is the backdrop's area: its content fills the panel.
      if (event.target === event.currentTarget) {
        setOpen(false);
      }
    },
    [setOpen],
  );
  return (
    // The backdrop click is a pointer shortcut; Escape and the close button are the keyboard's.
    <dialog
      id="drawer"
      ref={dialog}
      className="drawer"
      aria-label="Menu"
      onClose={() => {
        setOpen(false);
      }}
      onClick={onClick}
    >
      <div className="drawer-panel">
        <div className="drawer-header">
          {header}
          <button
            type="button"
            className="drawer-close"
            onClick={() => {
              setOpen(false);
            }}
          >
            <svg
              viewBox="0 0 20 20"
              width="20"
              height="20"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
            >
              <path d="m5 5 10 10M15 5 5 15" />
            </svg>
            <span className="visually-hidden">Close the menu</span>
          </button>
        </div>
        {open ? children : null}
        <div ref={setSlot} className="drawer-slot" />
      </div>
    </dialog>
  );
}
