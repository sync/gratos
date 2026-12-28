import type { LoadContext, PageProps } from "vessel-react";

import Playground from "../../lib/routes/playground.ts";
import { RouteView } from "../../lib/routeView.tsx";
import { stillLoader } from "../../lib/loaders.server.ts";

const route = { default: Playground };

export const load = ({ request }: LoadContext) => stillLoader(request);

export default function Page({ data }: PageProps<typeof load>) {
  return <RouteView route={route} data={data} />;
}
