// Hydrates the document with the browser's one Relay environment. The route that rendered on the
// server reads its query from that environment's response cache, filled from its loader's
// payloads, so hydration makes no /graphql request. Each navigation first loads the route chunks
// it needs, and a chunk a deploy removed loads the page again, once (app/reload.ts). A page that
// reload loaded carries `_reload` in its address, which is removed here, before the router reads
// the address.
//
// Its static imports are listed in vite.config.ts's ROOT_SHARED (the `shared` chunk): keep both
// in step.
import { startTransition } from "react";
import { hydrateRoot } from "react-dom/client";
import { RelayEnvironmentProvider } from "react-relay";
import { HydratedRouter } from "react-router/dom";

import { clientEnvironment } from "./relay/environment.ts";
import { reloadInstrumentation, withoutReloadParam } from "./reload.ts";

const address = withoutReloadParam(window.location.href);
if (address !== undefined) {
  window.history.replaceState(window.history.state, "", address);
}

startTransition(() => {
  hydrateRoot(
    document,
    <RelayEnvironmentProvider environment={clientEnvironment()}>
      <HydratedRouter instrumentations={[reloadInstrumentation]} />
    </RelayEnvironmentProvider>,
  );
});
