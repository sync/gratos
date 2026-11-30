// What the host gives React Router's loaders, through the load context: the GraphQL route, run
// in process inside the document request's Effect context (src/host/documents.ts). The host reads
// this key from the server build (entry.server.tsx re-exports it), so both use the one instance.
import { createContext } from "react-router";

export interface InProcessGraphQL {
  /**
   * Runs `request` through the /graphql route in process and hands its response to `read`,
   * which must read the body to the end: the run's scope stays open until `read` settles. The
   * run is aborted with `request.signal`.
   */
  readonly execute: <A>(request: Request, read: (response: Response) => Promise<A>) => Promise<A>;
}

export const graphqlContext = createContext<InProcessGraphQL>();
