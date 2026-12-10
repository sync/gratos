# @defer and @stream with Relay

Relay compiles `@defer`, `@stream` and `@stream_connection`, but its network layer reads neither standard incremental format. It expects flat payloads: each deferred or streamed payload carries its own `label` and `path`, and each streamed item is a payload of its own, at `[...listPath, index]`. It ends an operation when the Observable completes, and never reads `hasNext`. `gratos-server` sends those payloads itself when the client asks for them, so the fetch function only reads the body and hands each part to Relay. Against another server, the fetch function converts: the second half of this page is that converter.

## Asking for Relay's payloads

`gratos-server` sends three incremental formats (see [GraphQL over HTTP](/docs/server-http#the-incremental-format)). This site asks for Relay's own payloads first, `incrementalSpec=relay`, and offers graphql 17's format and the 2022 one at lower qualities, so the app still works against a server without Relay's payloads:

```ts file=apps/docs/app/relay/fetchGraphQL.ts
export const ACCEPT =
  "multipart/mixed; incrementalSpec=relay, multipart/mixed; incrementalSpec=v0.2; q=0.9, multipart/mixed; deferSpec=20220824; q=0.8, application/graphql-response+json, application/json";
```

At equal quality the server picks the 2022 format, then graphql 17's, so a client that wants Relay's payloads lists the others at a lower `q`. The fetch function picks how to read a response from its Content-Type: Relay's payloads pass through, and the other two formats go through their converters:

```ts file=apps/docs/app/relay/fetchGraphQL.ts
export const converterFor = (contentType: string | null): Converter => {
  if (contentType !== null && /;\s*incrementalspec="?relay"?\s*(;|$)/i.test(contentType)) {
    return fromRelayPayloads;
  }
  return contentType !== null && /;\s*incrementalspec="?v0\.2"?\s*(;|$)/i.test(contentType)
    ? createConverter()
    : toRelayPayloads;
};
```

The fetch function is otherwise plain: it posts the operation by its persisted id (see [Persisted queries](/docs/relay-persisted)), hands Relay each converted payload as it arrives, and aborts the request when Relay unsubscribes, which is what cancels the work on the server (the resolvers see the client leave):

```ts file=apps/docs/app/relay/fetchGraphQL.ts
export const readResponse = async (
  response: Response,
  next: (payload: GraphQLSingularResponse) => void,
  onFailure: (failure: Failure) => void = () => {},
): Promise<void> => {
  const convert = converterFor(response.headers.get("content-type"));
  for await (const text of readParts(response)) {
    const { payloads, failures, done } = convert(parseJson(text));
    for (const payload of payloads) {
      next(payload);
    }
    for (const failure of failures) {
      onFailure(failure);
    }
    if (done) {
      return;
    }
  }
  throw new Error("The response ended before its last part (hasNext: false).");
};
```

## Relay's payloads

Each part of the response is an array of payloads, which Relay can apply as one batch. The server converts graphql 17's format once its result hooks have seen each payload, so error masking and reporting work as for any other format:

- the initial payload holds `data`, `errors` and `extensions`;
- each streamed item is `{ data, label, path: [...listPath, index] }`;
- a deferred fragment, once it completes, is `{ data, label, path }`, holding the data at its path so far, its whole selection, so Relay needs no `deferDeduplicatedFields`. It carries every field error under that path again, because Relay clears an error it stored when a later payload resends the field's `null` without it;
- a fragment that fails is a payload with data, its failed field set to `null` and its error on that field, so Relay keeps going and the component reads the failure with `@catch` (see below);
- every failure goes last in its part, in a payload Relay skips, `{ "data": null, "extensions": {}, "failures": [...] }`, for the fetch function to log;
- the last payload of the response has `hasNext: false`, which Relay ignores: a body that ends without it was cut short, and the fetch function fails.

Relay matches each payload to its `@defer` or `@stream` by its label, so in this format the server refuses a query with a `@defer` or `@stream` that has none, with a request error (400 under `application/graphql-response+json`). relay-compiler writes them; a label written by hand passes the server's check but not Relay's matching, so send relay-compiler's documents.

## What the server sends otherwise

The playground shows a response before any conversion: each payload as `gratos-server` sent it, in graphql 17's format, numbered, with the time it arrived. This query defers a page's related pages, with a `@defer` that has no label. Relay needs one (relay-compiler adds it), and graphql-js supplies none, so the playground asks for graphql 17's format, never Relay's payloads, and reads the body itself:

```graphql file=apps/docs/content/snippets/RelatedPagesQuery.graphql
query RelatedPages {
  page(slug: "relay-converter") {
    title
    ... @defer {
      related(first: 3) {
        edges {
          node {
            title
          }
        }
      }
    }
  }
}
```

The first payload holds the title and announces the deferred fragment in `pending`; the next one sends its data by that fragment's `id`, in `incremental`, and closes it in `completed`, with `hasNext: false`. A streamed list sends its first `initialCount` items in the first payload, and the rest in `incremental[].items`, here one payload per item:

```graphql file=apps/docs/content/snippets/ChangelogStreamQuery.graphql
query Changelog {
  changelog(first: 3) {
    edges @stream(initialCount: 1) {
      node {
        package
        version
      }
    }
  }
}
```

## The converter, for another server

graphql 17's format announces each deferred fragment and each stream once, in `pending: [{ id, path, label }]`, sends their data by id (`incremental: [{ id, data, subPath? }]`, or `incremental: [{ id, items }]` for a stream), and says when each one is done, in `completed: [{ id, errors? }]`. A field selected both deferred and not is sent once, where the initial payload has it.

Relay wants the flat payloads instead, so the converter keeps the response's data as it grows: the initial data, each fragment's data merged at its path and `subPath`, each streamed item appended to its list. Then:

- each streamed item is a payload at once, at `[...listPath, index]`;
- a deferred fragment is one payload once it is completed (its data may arrive in several entries), holding the data at its path so far, with every field error under that path so far;
- a fragment that failed is a payload too, with data, so that Relay keeps going (see below);
- `hasNext: false` is returned as `done`, and the fetch function completes the Observable.

A converter keeps state across the parts of one response, so each response gets its own:

```ts file=apps/docs/app/relay/convertV02.ts
export const createConverter = (): Converter => {
  const pending = new Map<string, Pending>();
  let tree: JsonValue = {};
```

What each part converts to:

```ts file=apps/docs/app/relay/convert.ts
export interface Converted {
  /** The Relay payloads the part holds, in order: every patch first, then each failure. */
  readonly payloads: Array<GraphQLSingularResponse>;
  /**
   * What failed in the part, for the app to log. A failed deferred fragment is also in
   * `payloads` (its errors as field errors); a failed stream has no field Relay can hold its
   * errors on, so it is only here: its list keeps the items that arrived. So is a null streamed
   * item, at its own path, with the errors that nulled it.
   */
  readonly failures: ReadonlyArray<Failure>;
  /** True once the response has no more parts: the caller completes. */
  readonly done: boolean;
}
```

Because the deferred payload lacks the fields the initial payload already sent, Relay must be told it may: `deferDeduplicatedFields: true` on the environment. Relay 21's TypeScript declarations do not have the option yet, so the app declares it in a config type of its own:

```ts file=apps/docs/app/relay/environment.ts
export interface RelayConfig extends EnvironmentConfig {
  readonly deferDeduplicatedFields: boolean;
}
```

## When a deferred fragment fails

A fragment whose non-null field fails is reported in `completed[].errors`, possibly in a part with no `incremental` at all, and one part can hold both a failed fragment and a successful sibling's patch. Relay rejects a payload that has errors and no data, and ends the operation on it, so the converter emits every patch of the part first, then the failure as a payload for the fragment's label and path, with data, and with its errors as field errors:

```ts file=apps/docs/app/relay/convertV02.ts
// A stream's errors have no field to sit on; a fragment's are field errors (see above).
if (!isJsonList(value)) {
  failed.push(failurePayload(at, value, [...errors, ...errorsBelow(at.path)]));
}
```

The data is what the fragment's path holds so far, with only the field each error names set to null. Relay stores each error on that field, so the component reads the failure with `@catch`, as it reads any field error. The converter's tests read a deferred field so, from the page their recorded payloads come from:

```ts file=apps/docs/test/relay/fixture.ts
fragment fixture_readingTime on FixturePage {
  readingTime @catch(to: RESULT)
}
```

Four limits stay. A failed stream has no field Relay can hold its errors on (nulling the list would drop the items that arrived), so its list keeps those items and the failure goes only to the fetch function's `onFailure`. A null streamed item gets no payload, because Relay 21 links a record at an item's index and cannot store a null there. Relay drops a caught server error's message before it hands the error to a component. And a failure below an object no part has sent nulls that object.

## @stream_connection

`@stream_connection` is `@connection` with its edges streamed: relay-compiler turns it into `edges @stream` and a deferred `pageInfo`, and the converter delivers each edge as it arrives. The changelog uses it, and its "Show more" pages through `usePaginationFragment`, whose refetch query streams the same way:

```tsx file=apps/docs/app/components/changelogEntries.tsx
changelog(first: $first, after: $after)
  @stream_connection(key: "changelogEntries_changelog", initial_count: 1) {
  edges {
    node {
      id
      package
      version
      html
    }
  }
}
```

The SSR render needs none of this to arrive in stages: the server loader waits for every payload, then hands them to Relay at once (see [Server rendering](/docs/relay-ssr)). On a client navigation, each part renders as it comes: a docs page's related pages after the page, and the [changelog](/changelog)'s entries one by one.
