// Each page's loader: the route's own (apps/docs/app/routes/), run by lib/server.server.ts.
import "./routes/changelogArtifacts.ts";
import "./routes/homeArtifacts.ts";
import "./routes/pageArtifacts.ts";
import "./routes/searchArtifacts.ts";
import { loader as changelog } from "../../docs/app/routes/changelog.tsx";
import { loader as home } from "../../docs/app/routes/home.tsx";
import { loader as page } from "../../docs/app/routes/page.tsx";
import { loader as search } from "../../docs/app/routes/search.tsx";
import { existing, loadPage } from "./server.server.ts";

export const homeLoader = (request: Request) => loadPage(request, {}, home);

export const changelogLoader = (request: Request) => loadPage(request, {}, changelog);

export const searchLoader = (request: Request) => loadPage(request, {}, search);

/** The licence and the playgrounds load nothing. */
export const stillLoader = (request: Request) => loadPage(request, {}, async () => null);

export const pageLoader = (request: Request, slug: string) =>
  loadPage(request, { slug: existing(slug) }, page);
