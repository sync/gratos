import type { LoadContext, PageProps } from "vessel-react";

import Compile from "../../lib/routes/compile.ts";
import { RouteView } from "../../lib/routeView.tsx";
import { stillLoader } from "../../lib/loaders.server.ts";

const route = { default: Compile };

export const load = ({ request }: LoadContext) => stillLoader(request);

export default function Page({ data }: PageProps<typeof load>) {
  return <RouteView route={route} data={data} />;
}
