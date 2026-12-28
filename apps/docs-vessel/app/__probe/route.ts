// The resolvers' recorded ends, for the browser tests (apps/docs/src/services/Probe.ts).
import { probe, probing } from "../../lib/server.server.ts";

export const GET = (): Response =>
  probing ? Response.json(probe.ends()) : new Response(null, { status: 404 });
