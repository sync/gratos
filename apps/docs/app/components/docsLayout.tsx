// The three columns of a docs route (docs/plan.html, "Design"): the grouped sidebar, the content,
// and "On this page". Below the desktop breakpoint the sidebar moves into the navigation drawer
// (app/components/drawer.tsx), portalled there while the drawer is open; below the wide one,
// "On this page" is left out.
import { createPortal } from "react-dom";
import type { ReactNode } from "react";

import type { sidebar_navigation$key } from "../../src/generated/relay/sidebar_navigation.graphql.ts";
import { useDrawer } from "./drawer.tsx";
import { Sidebar } from "./sidebar.tsx";

export function DocsLayout({
  query,
  toc,
  children,
}: {
  readonly query: sidebar_navigation$key;
  readonly toc?: ReactNode;
  readonly children: ReactNode;
}) {
  const { open, slot } = useDrawer();
  return (
    <div className="docs-layout">
      <aside className="docs-sidebar">
        <Sidebar query={query} />
      </aside>
      {open && slot !== null ? createPortal(<Sidebar query={query} />, slot) : null}
      <main className="docs-main" id="content" tabIndex={-1}>
        {children}
      </main>
      <aside className="docs-toc">{toc}</aside>
    </div>
  );
}
