// Renders a document with a Relay environment of its own (one per request), and waits for the
// whole tree: the loaders have every payload already (the SSR contract), so the HTML is complete.
// React would still outline a large Suspense boundary (a deferred panel of highlighted code),
// sending its fallback in place and the content after it, swapped in by a script; with no
// progressive chunk limit, every boundary is rendered in place.
//
// It also exports the load-context key (app/context.ts): the host reads it from the server build,
// so the host and the build use the one instance of it.
import { renderToReadableStream } from "react-dom/server";
import { RelayEnvironmentProvider } from "react-relay";
import { ServerRouter } from "react-router";
import type { EntryContext } from "react-router";

import { createServerEnvironment } from "./relay/environment.ts";

export { graphqlContext } from "./context.ts";

export default async function handleRequest(
  request: Request,
  responseStatusCode: number,
  responseHeaders: Headers,
  routerContext: EntryContext,
): Promise<Response> {
  let status = responseStatusCode;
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
  await body.allReady;
  responseHeaders.set("content-type", "text/html; charset=utf-8");
  return new Response(body, { headers: responseHeaders, status });
}
