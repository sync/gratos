import type { LoadContext, PageProps } from "vessel-react";

import Search from "../../lib/routes/search.ts";
import { RouteView } from "../../lib/routeView.tsx";
import { searchLoader } from "../../lib/loaders.server.ts";

export const load = ({ request }: LoadContext) => searchLoader(request);

export default function Page({ data }: PageProps<typeof load>) {
  return <RouteView route={Search} data={data} />;
}
