// How many searches the tests' gate holds (SearchIndex.gated).
import { gate, probing } from "../../lib/server.server.ts";

export const GET = (): Response =>
  probing ? Response.json({ held: gate.held() }) : new Response(null, { status: 404 });
