// The notice of a navigation the reload guard refused (app/reload.ts): the site was deployed since
// this tab loaded, the route chunks the navigation needs are gone, and this build has reloaded
// once already. The navigation never started, so the page stays as it was; the notice says why and
// links to the target as a fresh document load, which the reader starts.
import { useSyncExternalStore } from "react";

import { freshHref, refusedNavigation } from "../reload.ts";

const serverSnapshot = (): string | undefined => undefined;

export function StaleBuildNotice() {
  const target = useSyncExternalStore(
    refusedNavigation.subscribe,
    refusedNavigation.get,
    serverSnapshot,
  );
  if (target === undefined) {
    return null;
  }
  return (
    <div className="stale-build" role="alert" data-testid="stale-build">
      <p>
        This page could not open: the site was updated after this tab loaded it.{" "}
        <a href={freshHref(target)}>Reload</a>
      </p>
    </div>
  );
}
