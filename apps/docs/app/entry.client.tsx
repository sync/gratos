// Hydrates the document with the browser's one Relay environment. The route that rendered on the
// server reads its query from that environment's response cache, filled from its loader's
// payloads, so hydration makes no /graphql request. Each navigation first loads the route chunks
// it needs, and a chunk a deploy removed loads the page again, once (app/reload.ts).
import { startTransition } from "react";
import { hydrateRoot } from "react-dom/client";
import { RelayEnvironmentProvider } from "react-relay";
import { HydratedRouter } from "react-router/dom";

import { clientEnvironment } from "./relay/environment.ts";
import { reloadInstrumentation } from "./reload.ts";

startTransition(() => {
  hydrateRoot(
    document,
    <RelayEnvironmentProvider environment={clientEnvironment()}>
      <HydratedRouter instrumentations={[reloadInstrumentation]} />
    </RelayEnvironmentProvider>,
  );
});
