// A page of the site, as Vessel shows it: with its loader's data in its document, and with what the
// browser loaded for it (lib/navigate.ts) after a navigation.
import { use, useEffect, useState } from "react";
import type { ComponentType } from "react";

import { ErrorPage } from "../../docs/app/components/shell.tsx";
import { loadFor, taken } from "./navigate.ts";
import { At, OnScreen, serverWhere, WithData } from "./router.tsx";
import type { Place } from "./router.tsx";
import type { RouteData } from "./routes.ts";
import type { PageData } from "./server.server.ts";
import { makeWhere, spotNow } from "./where.ts";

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
    <OnScreen where={entry.where}>
      <WithData data={settled.loaded}>
        <Route />
      </WithData>
    </OnScreen>
  );
}

/** The document's page: the browser takes it over where its address says. */
function Loaded({
  route: Route,
  place,
  loaded,
}: {
  readonly route: ComponentType;
  readonly place: Place;
  readonly loaded: RouteData;
}) {
  const [where] = useState(() =>
    typeof window === "undefined"
      ? serverWhere(place.search)
      : makeWhere({ ...spotNow(), search: place.search }),
  );
  return (
    <OnScreen where={where}>
      <WithData data={loaded}>
        <Route />
      </WithData>
    </OnScreen>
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
        <Loaded route={Route} place={data.place} loaded={data.loaded} />
      )}
    </At>
  );
}
