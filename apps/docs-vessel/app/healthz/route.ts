// Railway's deploy check, as the site's own (apps/docs/src/host/app.ts): it answers once the
// GraphQL server is up, with the deployment that a deploy wrote into this app's folder.
import { resolve } from "node:path";

import { DEPLOYMENT_FILE, readDeployment } from "../../../docs/src/host/deployment.ts";
import "../../lib/server.server.ts";

const deployment = readDeployment(resolve(DEPLOYMENT_FILE));

export const GET = (): Response =>
  Response.json(deployment, { headers: { "cache-control": "no-store" } });
