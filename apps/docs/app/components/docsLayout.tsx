// The three columns of a docs route: the sidebar, the content, and "On this page". Plain markup
// with class names; the design is D5's (docs/plan.html, "Design").
import type { ReactNode } from "react";

import type { sidebar_navigation$key } from "../../src/generated/relay/sidebar_navigation.graphql.ts";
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
  return (
    <div className="docs-layout">
      <aside className="docs-sidebar">
        <Sidebar query={query} />
      </aside>
      <main className="docs-main">{children}</main>
      <aside className="docs-toc">{toc}</aside>
    </div>
  );
}
