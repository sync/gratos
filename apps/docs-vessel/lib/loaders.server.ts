// Each page's loader: the route's own (apps/docs/app/routes/), run by lib/server.server.ts.
import "./routes/homeArtifacts.ts";
import "./routes/pageArtifacts.ts";
import { loader as home } from "../../docs/app/routes/home.tsx";
import { loader as page } from "../../docs/app/routes/page.tsx";
import { existing, loadPage } from "./server.server.ts";

export const homeLoader = (request: Request) => loadPage(request, {}, home);

export const pageLoader = (request: Request, slug: string) =>
  loadPage(request, { slug: existing(slug) }, page);
