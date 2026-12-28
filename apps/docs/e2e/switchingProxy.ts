// One origin whose server changes, for the deploy tests: apps/docs/e2e/deploy.spec.ts and the Vessel
// app's. The browser's HTTP cache stays on, which Playwright's page.route would turn off.
import { createServer, request as httpRequest } from "node:http";

import { RELOAD_PARAM } from "../app/reload.ts";

/**
 * A proxy on 127.0.0.1 that forwards each request to `before` until `deploy()`, then to `after`,
 * as is (method, headers, body, and the answer's status, headers and body, streamed). From the
 * deploy on, it records each document, `.data` and `.md` request the browser sends (a response
 * the browser takes from its cache never reaches it), any request carrying `_reload`, and what
 * build B refused the page: a missing asset (below `assets`), a retired documentId. It records every request for
 * React Router's route manifest (`/__manifest`, lazy route discovery) too; with
 * `discoveryAfterDeploy`, those go to `after` from the start, as when a deploy comes between a
 * page's load and its discovery of the routes it links to.
 */
export const switchingProxy = async (
  before: string,
  after: string,
  {
    discoveryAfterDeploy = false,
    assets = "/assets/",
  }: { readonly discoveryAfterDeploy?: boolean; readonly assets?: string } = {},
) => {
  let deployed = false;
  const documents: Array<string> = [];
  const dataRequests: Array<string> = [];
  const markdownRequests: Array<{ readonly path: string; readonly conditional: boolean }> = [];
  const reloadRequests: Array<string> = [];
  const failures: Array<string> = [];
  const manifests: Array<string> = [];
  const server = createServer((incoming, outgoing) => {
    const path = incoming.url ?? "/";
    const parsed = new URL(path, before);
    const manifest = parsed.pathname === "/__manifest";
    if (manifest) {
      manifests.push(path);
    }
    const upstream = new URL(deployed || (manifest && discoveryAfterDeploy) ? after : before);
    const recording = deployed;
    if (recording && incoming.headers["sec-fetch-dest"] === "document") {
      documents.push(parsed.pathname);
    }
    if (recording && parsed.pathname.endsWith(".data")) {
      dataRequests.push(parsed.pathname);
    }
    if (recording && parsed.pathname.endsWith(".md")) {
      markdownRequests.push({
        path: parsed.pathname,
        conditional: typeof incoming.headers["if-none-match"] === "string",
      });
    }
    if (recording && parsed.searchParams.has(RELOAD_PARAM)) {
      reloadRequests.push(path);
    }
    const forwarded = httpRequest(
      new URL(path, upstream),
      { method: incoming.method, headers: { ...incoming.headers, host: upstream.host } },
      (answer) => {
        const pathname = new URL(path, upstream).pathname;
        if (recording && pathname.startsWith(assets) && answer.statusCode === 404) {
          failures.push(`missing ${pathname}`);
        }
        if (recording && pathname === "/graphql") {
          let body = "";
          answer.on("data", (chunk: Buffer) => {
            body += chunk.toString();
          });
          answer.on("end", () => {
            if (body.includes("PERSISTED_DOCUMENT_NOT_FOUND")) {
              failures.push("retired documentId");
            }
          });
        }
        outgoing.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
        answer.pipe(outgoing);
      },
    );
    forwarded.on("error", () => {
      outgoing.destroy();
    });
    outgoing.on("close", () => {
      if (!outgoing.writableFinished) {
        forwarded.destroy();
      }
    });
    incoming.pipe(forwarded);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("the proxy has no port");
  }
  return {
    origin: `http://127.0.0.1:${address.port}`,
    documents,
    dataRequests,
    markdownRequests,
    reloadRequests,
    failures,
    manifests,
    deploy: () => {
      deployed = true;
    },
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
  };
};
