// Real Relay environments for the converter tests, configured as the app's are
// (app/relay/environment.ts: deferDeduplicatedFields): one over the app's fetch function, run to
// its end, and one whose network the test feeds by hand, one converted payload at a time (fixtureQuery
// by default, or any other operation, such as test/relay/siblings.ts's).
import {
  createOperationDescriptor,
  createReaderSelector,
  Environment,
  fetchQuery,
  getRequest,
  Network,
  Observable,
  RecordSource,
  Store,
} from "relay-runtime";
import type {
  ConcreteRequest,
  GraphQLResponse,
  OperationDescriptor,
  INetwork,
  PayloadError,
  ReaderFragment,
  Variables,
} from "relay-runtime";

import type { RelayConfig } from "../../app/relay/environment.ts";
import { createFetch } from "../../app/relay/fetchGraphQL.ts";
import fixtureQuery from "../../src/generated/relay-test/fixtureQuery.graphql.ts";
import { persisted } from "./fixtures.ts";

const environmentWith = (network: INetwork, deferDeduplicatedFields = true): Environment => {
  const config: RelayConfig = {
    network,
    store: new Store(new RecordSource()),
    deferDeduplicatedFields,
  };
  return new Environment(config);
};

/**
 * Runs `fixtureQuery` on a real Relay environment, over the app's fetch function, to its end, on a
 * server that trusts it (fixtureDocuments(fixtureQuery)).
 */
export const runPageQuery = async (origin: string, accept: string) => {
  const environment = environmentWith(
    Network.create(createFetch({ url: `${origin}/graphql`, accept })),
  );
  await new Promise<void>((resolve, reject) => {
    fetchQuery(environment, persisted(fixtureQuery), { slug: "relay" }).subscribe({
      complete: resolve,
      error: reject,
    });
  });
  return environment.getStore().getSource();
};

/** The field errors Relay stored on record `id`, by field. */
export const fieldErrorsOf = (
  source: ReturnType<Store["getSource"]>,
  id: string,
): Record<string, ReadonlyArray<PayloadError>> | undefined => {
  const record = source.get(id);
  const errors: unknown = record?.["__errors"];
  return typeof errors === "object" && errors !== null
    ? Object.fromEntries(Object.entries(errors))
    : undefined;
};

/** An operation (fixtureQuery by default) on a real environment whose network the test feeds by hand. */
export interface Fed {
  readonly environment: Environment;
  readonly operation: OperationDescriptor;
  /** What the operation's observer saw: "next" per payload, then "error: …" or "complete". */
  readonly events: Array<string>;
  /** Hands Relay one payload, as the fetch function's sink does. */
  readonly next: (payload: GraphQLResponse) => void;
  readonly complete: () => void;
  /** Whether Relay still counts the operation as in flight. */
  readonly active: () => boolean;
  /** What a component reading `fragment` on record `id` gets (useFragment reads the same). */
  readonly read: (
    fragment: ReaderFragment,
    id: string,
  ) => ReturnType<Environment["lookup"]>["data"];
}

export const feedQuery = (
  query: ConcreteRequest = fixtureQuery,
  variables: Variables = { slug: "relay" },
  /** The environment's option, as the app sets it (true) by default. */
  deferDeduplicatedFields = true,
): Fed => {
  /** The network's sink, once Relay has called the network. */
  let sink:
    | { readonly next: (payload: GraphQLResponse) => void; readonly complete: () => void }
    | undefined;
  const environment = environmentWith(
    Network.create(() =>
      Observable.create<GraphQLResponse>((created) => {
        sink = {
          next: (payload) => {
            created.next(payload);
          },
          complete: () => {
            created.complete();
          },
        };
      }),
    ),
    deferDeduplicatedFields,
  );
  const operation = createOperationDescriptor(getRequest(query), variables);
  const events: Array<string> = [];
  environment.execute({ operation }).subscribe({
    next: () => {
      events.push("next");
    },
    error: (error: Error) => {
      events.push(`error: ${error.message}`);
    },
    complete: () => {
      events.push("complete");
    },
  });
  const opened = () => {
    if (sink === undefined) {
      throw new Error("Relay did not call the network");
    }
    return sink;
  };
  return {
    environment,
    operation,
    events,
    next: (payload) => {
      opened().next(payload);
    },
    complete: () => {
      opened().complete();
    },
    active: () => environment.isRequestActive(operation.request.identifier),
    read: (fragment, id) =>
      environment.lookup(createReaderSelector(fragment, id, {}, operation.request)).data,
  };
};

/** The `page.sections` list of an operation's data (nullItemQuery's, say), as Relay reads it. */
export const sectionsOf = (data: unknown): ReadonlyArray<unknown> => {
  const page: unknown =
    typeof data === "object" && data !== null && "fixturePage" in data
      ? data.fixturePage
      : undefined;
  const sections: unknown =
    typeof page === "object" && page !== null && "sections" in page ? page.sections : undefined;
  if (!Array.isArray(sections)) {
    throw new TypeError("The data has no page.sections list");
  }
  return sections;
};
