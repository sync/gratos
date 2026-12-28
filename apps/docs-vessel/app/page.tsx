import type { LoadContext, PageProps } from "vessel-react";

import Home, { clientLoader } from "../lib/routes/home.ts";
import { RouteView } from "../lib/routeView.tsx";
import { homeLoader } from "../lib/loaders.server.ts";

const route = { default: Home, clientLoader };

export const load = ({ request }: LoadContext) => homeLoader(request);

export default function Page({ data }: PageProps<typeof load>) {
  return <RouteView route={route} data={data} />;
}
