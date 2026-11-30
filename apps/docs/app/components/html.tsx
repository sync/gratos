// HTML from the content index (a page's body, a highlighted sample), rendered as it is. React 19
// sets an element's innerHTML again on every render whose dangerouslySetInnerHTML is a new object,
// even with the same string, so a re-render after hydration (a deferred payload, say) would
// replace the server's DOM. Memoized on its string, the element keeps the nodes it hydrated.
import { memo, useMemo } from "react";

export const Html = memo(function Html({
  html,
  className,
}: {
  readonly html: string;
  readonly className?: string | undefined;
}) {
  const inner = useMemo(() => ({ __html: html }), [html]);
  return <div className={className} dangerouslySetInnerHTML={inner} />;
});
