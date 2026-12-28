// react-relay, for a bundler with no Babel (tsconfig.json's `paths` puts it in react-relay's
// place): its `graphql` tag stands for the artifact relay-compiler wrote for the operation it names,
// among those its route registered (lib/routes/). The rest is react-relay's own:
// what the site uses of it, so that a page which starts using more fails the type check.
//
// `react-relay/index.js` is react-relay by a name `paths` does not cover, and that Vessel's server
// bundle leaves external, so the server has one copy.
import type { GraphQLTaggedNode } from "relay-runtime";

export {
  loadQuery,
  RelayEnvironmentProvider,
  useFragment,
  usePaginationFragment,
  usePreloadedQuery,
  useRelayEnvironment,
} from "react-relay/index.js";
export type { PreloadedQuery } from "react-relay/index.js";
export type { GraphQLTaggedNode } from "relay-runtime";

const artifacts = new Map<string, GraphQLTaggedNode>();

/** Registers artifacts by their operation's or fragment's name. */
export const register = (nodes: Readonly<Record<string, GraphQLTaggedNode>>): void => {
  for (const [name, node] of Object.entries(nodes)) {
    artifacts.set(name, node);
  }
};

/**
 * The artifact of the operation or fragment `document` defines, found when Relay first reads it: a
 * bundler may run a route's tags before the module that registers their artifacts. Relay reads a
 * tag's `default` when it has one (relay-runtime's getNode).
 */
export const graphql = (document: TemplateStringsArray): GraphQLTaggedNode => {
  const name =
    /(?:query|fragment|subscription|mutation)\s+(\w+)/.exec(document[0] ?? "")?.[1] ?? "";
  const tag: object = {
    get default(): GraphQLTaggedNode {
      const node = artifacts.get(name);
      if (node === undefined) {
        throw new Error(`No artifact is registered for ${name} (lib/routes/).`);
      }
      return node;
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Relay's types leave out the form its getNode reads.
  return tag as GraphQLTaggedNode;
};
