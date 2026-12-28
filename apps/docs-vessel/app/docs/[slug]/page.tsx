import type { LoadContext, PageProps } from "vessel-react";

import DocsPage, { clientLoader } from "../../../lib/routes/page.ts";
import { RouteView } from "../../../lib/routeView.tsx";
import { pageLoader } from "../../../lib/loaders.server.ts";

const route = { default: DocsPage, clientLoader };

export const load = ({ request, params }: LoadContext<"slug">) => pageLoader(request, params.slug);

export default function Page({ data }: PageProps<typeof load>) {
  return <RouteView route={route} data={data} />;
}
