import type { LoadContext, PageProps } from "vessel-react";

import Search, { clientLoader } from "../../lib/routes/search.ts";
import { RouteView } from "../../lib/routeView.tsx";
import { searchLoader } from "../../lib/loaders.server.ts";

const route = { default: Search, clientLoader };

export const load = ({ request }: LoadContext) => searchLoader(request);

export default function Page({ data }: PageProps<typeof load>) {
  return <RouteView route={route} data={data} />;
}
