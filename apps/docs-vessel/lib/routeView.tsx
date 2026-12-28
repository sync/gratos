// A page of the site, as Vessel shows it: with its loader's data in its document, and with what the
// browser loaded for it (lib/navigate.ts) after a navigation.
import { use, useEffect, useState } from "react";
import type { ComponentType } from "react";

import { ErrorPage } from "../../docs/app/components/shell.tsx";
import { loadFor, taken } from "./navigate.ts";
import { At, WithData } from "./router.tsx";
import type { Place } from "./router.tsx";
import type { PageData } from "./server.server.ts";

function Navigated({ place }: { readonly place: Place }) {
  const [entry] = useState(() => loadFor(place));
  useEffect(() => {
    taken(place, entry);
  }, [place, entry]);
  const settled = entry.settled ?? use(entry.promise);
  if ("status" in settled) {
    return <ErrorPage notFound={settled.status === 404} />;
  }
  const { default: Route } = settled.module;
  return (
    <WithData data={settled.loaded}>
      <Route />
    </WithData>
  );
}

/** The page of `route`, from its Vessel page's `data`. */
export function RouteView({
  route: Route,
  data,
}: {
  readonly route: ComponentType;
  readonly data: PageData;
}) {
  return (
    <At place={data.place}>
      {data.loaded === undefined ? (
        <Navigated place={data.place} />
      ) : (
        <WithData data={data.loaded}>
          <Route />
        </WithData>
      )}
    </At>
  );
}
