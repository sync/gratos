import type { LoadContext, PageProps } from "vessel-react";

import License from "../../lib/routes/license.ts";
import { RouteView } from "../../lib/routeView.tsx";
import { licenseLoader } from "../../lib/loaders.server.ts";

export const load = ({ request }: LoadContext) => licenseLoader(request);

export default function Page({ data }: PageProps<typeof load>) {
  return <RouteView route={License} data={data} />;
}
