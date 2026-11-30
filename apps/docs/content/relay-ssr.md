# Server rendering

This site renders every page on the server with React Router and Relay, and the browser hydrates it without a single GraphQL request. The deferred panels and the streamed changelog are in the HTML too: the server waits for every payload of a route's query before it renders. On a later client navigation, the same query runs over `/graphql`, and its deferred and streamed parts render as they arrive.

## The contract

- **On a document request**, the route's server loader runs its query in process, waits for every payload (`@defer` and `@stream` included), converts them into Relay payloads, and returns them as one array. The HTML is complete, a CDN can cache it, and hydration makes no request.
- **In the browser**, the route puts those payloads into its Relay environment's response cache and loads the query from there, so the server render and the hydration read the same data. Once the page has hydrated, the entry is removed, so a later navigation back never reads stale payloads.
- **On a client navigation**, the route's `clientLoader` calls `loadQuery` over `/graphql`, and never calls the server loader.

A docs page's two loaders, the server's and the client's:

```tsx file=apps/docs/app/routes/page.tsx
export const loader = async ({ request, params, context }: LoaderFunctionArgs) => {
  const preloaded = await preload<pageQuery>(context, request, query, {
    slug: params["slug"] ?? "",
  });
  if (!found(preloaded, "page")) {
    // A null page with errors is a failed lookup (the server's fault); without, an absent page.
    // oxlint-disable-next-line typescript/only-throw-error -- a loader answers a status this way.
    throw failed(preloaded)
      ? data("The page could not be loaded.", { status: 500 })
      : data("No such page.", { status: 404 });
  }
  return preloaded;
};

export const clientLoader = ({ params }: ClientLoaderFunctionArgs): QueryData<pageQuery> => ({
  ref: loadQuery<pageQuery>(
    clientEnvironment(),
    query,
    { slug: params["slug"] ?? "" },
    { fetchPolicy: "network-only" },
  ),
});
```

## Preloading in process

The loader does not fetch `/graphql` over the network: it runs the GraphQL route in process, inside the document request's Effect context, which React Router's load context hands down. So the query shares the page's trace, and it is cancelled with the page:

```ts file=apps/docs/app/relay/preloaded.ts
  const { params } = getRequest(query);
  const graphql = context.get(graphqlContext);
  const payloads = await graphql.execute(
    new Request(new URL("/graphql", request.url), {
      method: "POST",
      headers: { "content-type": "application/json", accept: ACCEPT },
      body: requestBody(params, variables),
      // Aborted with the document request: the query is cancelled with the page.
      signal: request.signal,
    }),
    async (response) => {
      const all: Array<GraphQLSingularResponse> = [];
      await readResponse(response, (payload) => {
        all.push(payload);
      });
      return all;
    },
  );
  return { preloaded: { key: cacheKeyOf(params), variables, payloads } };
};
```

The host builds a Request for the query, runs `effectRoute(server)` on it, and keeps the run's scope open until the response has been read to its end: closing it earlier would count as a cancel. The run is tied to the document request's abort signal:

```ts file=apps/docs/src/host/documents.ts
export const inProcess = (server: Server, context: Context.Context<never>): InProcessGraphQL => {
  const route = effectRoute(server);
  return {
    execute: (request, read) =>
      Effect.runPromiseWith(context)(
        Effect.scoped(
          route(HttpServerRequest.fromWeb(request)).pipe(
            Effect.flatMap((response) =>
              Effect.promise(() => read(HttpServerResponse.toWeb(response, { context }))),
            ),
          ),
        ),
        { signal: request.signal },
      ),
  };
};
```

## Hydrating from the payloads

The route component puts the loader's payloads into the environment's response cache, loads the query from it, and clears the cache once it has hydrated:

```ts file=apps/docs/app/relay/preloaded.ts
export const usePreloaded = <T extends OperationType>(
  query: GraphQLTaggedNode,
  data: QueryData<T>,
): PreloadedQuery<T> => {
  const environment = useRelayEnvironment();
  const ref = useMemo(() => {
    if ("ref" in data) {
      return data.ref;
    }
    const { key, variables, payloads } = data.preloaded;
    cacheOf(environment).set(key, variables, [...payloads]);
    return loadQuery<T>(environment, query, variables, { fetchPolicy: "network-only" });
  }, [environment, query, data]);
  useEffect(() => {
    if ("preloaded" in data) {
      // Hydrated: a later navigation back to this page never reads these payloads again.
      cacheOf(environment).clear();
    }
    return () => {
      ref.dispose();
    };
  }, [environment, data, ref]);
  return ref;
};
```

The environments differ on each side. On the server, each document request gets an environment of its own, whose fetch function answers only from the response cache: a query its loader did not preload is an error, never a request. In the browser there is one environment, over `/graphql`, which reads the cache first:

```ts file=apps/docs/app/relay/environment.ts
export const createServerEnvironment = (): Environment =>
  make(true, (cache) => {
    const fetchFn: FetchFunction = (params, variables) => {
      const cached = cache.get(cacheKeyOf(params), variables);
      return cached === null
        ? Observable.create((sink) => {
            sink.error(new Error(`${params.name} was not preloaded by its route's loader.`));
          })
        : Observable.from(cached);
    };
    return Network.create(fetchFn);
  });
```

## Rendering the whole tree

The document waits for every Suspense boundary (`allReady`) before it responds. React would still outline a large boundary, such as a deferred panel of highlighted code: it would send the fallback in place, then the content later in the response, swapped in by a script. With no progressive chunk limit, every boundary is rendered in place:

```tsx file=apps/docs/app/entry.server.tsx
const body = await renderToReadableStream(
  <RelayEnvironmentProvider environment={createServerEnvironment()}>
    <ServerRouter context={routerContext} url={request.url} />
  </RelayEnvironmentProvider>,
  {
    signal: request.signal,
    progressiveChunkSize: Number.POSITIVE_INFINITY,
    onError(error: unknown) {
      status = 500;
      // oxlint-disable-next-line no-console -- the server's log is where a render error goes.
      console.error(error);
    },
  },
);
```

## One copy of each module

The server build leaves `gratos-server`, `effect` and `graphql` external (Vite's `ssr.external`), so the host process and the build share one instance of each, and their module state (the server's per-request maps, the Effect layer's route state) is never split:

```ts file=apps/docs/vite.config.ts
ssr: { external: ["gratos-server", "effect", "graphql"] },
```

The site's tests check all of it: a document holds every deferred and streamed part, two concurrent renders each get only their own records, the in-process query has the document's trace id and is aborted with it, and a production start loads each of those packages once.
