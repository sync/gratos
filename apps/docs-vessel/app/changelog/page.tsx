import type { LoadContext, PageProps } from "vessel-react";

import Changelog from "../../lib/routes/changelog.ts";
import { RouteView } from "../../lib/routeView.tsx";
import { changelogLoader } from "../../lib/loaders.server.ts";

export const load = ({ request }: LoadContext) => changelogLoader(request);

export default function Page({ data }: PageProps<typeof load>) {
  return <RouteView route={Changelog} data={data} />;
}
