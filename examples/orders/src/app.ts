// The app's entry: the generated schema served by the wiring in graphql.ts. It is the one module
// that imports both, so `gratos dev` reloads the whole app by importing a new copy of it
// (docs/plan.html "Faster everywhere", S8). server.ts imports it only dynamically: in production
// at start, in dev through serveDev, once per save.
import { getSchema } from "./generated/schema.ts";
import { appLayer } from "./graphql.ts";
import type { AppOptions } from "./graphql.ts";

/** The app as a layer on an HttpServer, with the schema as generated now. */
export const app = (options: AppOptions = {}) => appLayer(getSchema(), options);
