// Compressed responses (docs/plan.html "A compile playground", P2; src/host/app.ts and
// src/host/caching.ts), on the host's routes over the production build. Requests go through
// node:http, not fetch, which would decode the body itself:
// - the pages handler (static files, then React Router's documents and `.data` answers) answers
//   zstd, gzip, br or nothing, by the request's Accept-Encoding and its q-values, with
//   `Vary: Accept-Encoding` on every 200, and bytes that decode to the uncompressed answer;
// - a static file's ETag is weak and varied on every answer (200, 206, 304: an asset, a page's
//   Markdown, the favicon), so revalidating with a compressed answer's tag gets a 304 with its
//   200's Vary and Cache-Control; an If-Range never matches a weak tag; a range request gets the
//   uncompressed bytes; HEAD gets GET's headers;
// - an Accept-Encoding longer than any browser sends is answered uncompressed, without parsing it,
//   and still varies on it;
// - /graphql is not compressed;
// - the compile playground's compiler is sent as the build's `.br` (src/host/precompressed.ts, P4)
//   whenever the request takes br, whatever else it takes, with the asset's type and ETag; every other
//   answer for it is the same as for any asset.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IncomingHttpHeaders } from "node:http";
import { brotliDecompressSync, gunzipSync, zstdDecompressSync } from "node:zlib";

import { getRequest } from "relay-runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { IMMUTABLE } from "../src/host/caching.ts";
import { acceptsBrotli } from "../src/host/precompressed.ts";
import searchQuery from "../src/generated/relay/searchQuery.graphql.ts";
import { appDir, serve } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";

let served: Served;

beforeAll(async () => {
  served = await serve();
});

afterAll(async () => {
  await served.close();
});

interface Answer {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: Buffer;
}

/** One request, its body as sent (never decoded). */
const send = (
  path: string,
  options: {
    method?: string;
    headers?: Record<string, string | Array<string>>;
    body?: string;
  } = {},
  origin = served.origin,
): Promise<Answer> =>
  new Promise((resolve, reject) => {
    const outgoing = request(
      `${origin}${path}`,
      { method: options.method ?? "GET", headers: options.headers },
      (incoming) => {
        const chunks: Array<Buffer> = [];
        incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
        incoming.on("end", () => {
          resolve({
            status: incoming.statusCode ?? 0,
            headers: incoming.headers,
            body: Buffer.concat(chunks),
          });
        });
        incoming.on("error", reject);
      },
    );
    outgoing.on("error", reject);
    outgoing.end(options.body);
  });

/** The body as the client reads it, decoded by its Content-Encoding. */
const decoded = (answer: Answer): Buffer => {
  switch (answer.headers["content-encoding"]) {
    case undefined:
      return answer.body;
    case "br":
      return brotliDecompressSync(answer.body);
    case "gzip":
      return gunzipSync(answer.body);
    case "zstd":
      return zstdDecompressSync(answer.body);
    default:
      throw new Error(`unexpected Content-Encoding ${answer.headers["content-encoding"]}`);
  }
};

const variesOnEncoding = (answer: Answer): boolean =>
  (answer.headers.vary ?? "")
    .split(",")
    .some((name) => name.trim().toLowerCase() === "accept-encoding");

/** The Accept-Encoding of a browser that takes zstd. */
const BROWSER = "gzip, deflate, br, zstd";

const assetsDir = new URL("build/client/assets/", appDir);

/** The entry chunk: a JavaScript asset well over 1 KB. */
const entryAsset = () => {
  const name = readdirSync(assetsDir).find((file) => /^entry\.client-.*\.js$/.test(file));
  if (name === undefined) {
    throw new Error("no entry.client asset in build/client/assets");
  }
  return { path: `/assets/${name}`, bytes: readFileSync(new URL(name, assetsDir)) };
};

/** An asset matching `pattern`, and its precompressed `.br` (scripts/precompress.ts). */
const precompressedAsset = (pattern: RegExp) => {
  const name = readdirSync(assetsDir).find((file) => pattern.test(file));
  if (name === undefined) {
    throw new Error(`no asset matching ${String(pattern)} in build/client/assets`);
  }
  return {
    path: `/assets/${name}`,
    bytes: readFileSync(new URL(name, assetsDir)),
    brotli: readFileSync(new URL(`${name}.br`, assetsDir)),
  };
};

describe("compressed responses", () => {
  it("negotiates an asset's encoding by Accept-Encoding, and always varies on it", async () => {
    const { path, bytes } = entryAsset();
    expect(bytes.length).toBeGreaterThan(1024);
    for (const [accept, encoding] of [
      ["br", "br"],
      ["gzip", "gzip"],
      ["gzip, br", "br"],
      ["br;q=0, gzip", "gzip"],
      ["identity", undefined],
      [undefined, undefined],
    ] as const) {
      const answer = await send(path, {
        headers: accept === undefined ? {} : { "accept-encoding": accept },
      });
      expect(answer.status, `Accept-Encoding: ${accept}`).toBe(200);
      expect(answer.headers["content-encoding"], `Accept-Encoding: ${accept}`).toBe(encoding);
      expect(variesOnEncoding(answer), `Accept-Encoding: ${accept}`).toBe(true);
      expect(decoded(answer).equals(bytes), `Accept-Encoding: ${accept}`).toBe(true);
      if (encoding !== undefined) {
        expect(answer.body.length).toBeLessThan(bytes.length);
      }
    }
  });

  it("negotiates a page's and its .data answer's encoding, zstd then gzip then br", async () => {
    for (const path of ["/docs/relay", "/docs/relay.data"]) {
      const plain = await send(path);
      expect(plain.status, path).toBe(200);
      expect(plain.headers["content-encoding"], path).toBeUndefined();
      expect(variesOnEncoding(plain), path).toBe(true);
      for (const [accept, encoding] of [
        [BROWSER, "zstd"],
        ["gzip, deflate, br", "gzip"],
        ["zstd;q=0, br, gzip", "gzip"],
        // The host's order decides among what the request takes, not the q-values' weights.
        ["gzip, *;q=0.1", "zstd"],
        ["br", "br"],
        ["gzip", "gzip"],
        ["identity", undefined],
      ] as const) {
        const answer = await send(path, { headers: { "accept-encoding": accept } });
        const label = `${path}, Accept-Encoding: ${accept}`;
        expect(answer.status, label).toBe(200);
        expect(answer.headers["content-encoding"], label).toBe(encoding);
        expect(variesOnEncoding(answer), label).toBe(true);
        expect(decoded(answer).toString("utf8"), label).toBe(plain.body.toString("utf8"));
      }
    }
  });

  it("gives every static file's 200, 206 and 304 a weak ETag and Vary: Accept-Encoding", async () => {
    // An asset, a page's Markdown and the favicon: all served by the static handler.
    for (const path of [entryAsset().path, "/docs/relay.md", "/favicon.svg"]) {
      const whole = await send(path, { headers: { "accept-encoding": "br" } });
      const ranged = await send(path, { headers: { "accept-encoding": "br", range: "bytes=0-9" } });
      const revalidated = await send(path, {
        headers: { "accept-encoding": "br", "if-none-match": whole.headers.etag ?? "" },
      });
      for (const [answer, status] of [
        [whole, 200],
        [ranged, 206],
        [revalidated, 304],
      ] as const) {
        expect(answer.status, `${path} ${status}`).toBe(status);
        expect(answer.headers.etag?.startsWith('W/"'), `${path} ${status}`).toBe(true);
        expect(variesOnEncoding(answer), `${path} ${status}`).toBe(true);
      }
    }
  });

  it("gives an asset a weak ETag, and its 304 the 200's Vary and Cache-Control", async () => {
    const { path } = entryAsset();
    const plain = await send(path);
    const compressed = await send(path, { headers: { "accept-encoding": "br" } });
    for (const answer of [plain, compressed]) {
      expect(answer.headers.etag?.startsWith('W/"')).toBe(true);
    }
    const revalidated = await send(path, {
      headers: { "accept-encoding": "br", "if-none-match": compressed.headers.etag ?? "" },
    });
    expect(revalidated.status).toBe(304);
    expect(revalidated.headers.etag).toBe(compressed.headers.etag);
    expect(variesOnEncoding(revalidated)).toBe(true);
    expect(revalidated.headers["cache-control"]).toBe(IMMUTABLE);
  });

  it("answers a range uncompressed, and an If-Range with a weak tag with the whole file", async () => {
    const { path, bytes } = entryAsset();
    const ranged = await send(path, {
      headers: { "accept-encoding": "br", range: "bytes=0-99" },
    });
    expect(ranged.status).toBe(206);
    expect(ranged.headers["content-encoding"]).toBeUndefined();
    expect(ranged.body.equals(bytes.subarray(0, 100))).toBe(true);
    expect(ranged.headers.etag?.startsWith('W/"')).toBe(true);

    const { etag } = (await send(path, { headers: { "accept-encoding": "br" } })).headers;
    const whole = await send(path, {
      headers: { "accept-encoding": "br", range: "bytes=0-99", "if-range": etag ?? "" },
    });
    expect(whole.status).toBe(200);
    expect(decoded(whole).equals(bytes)).toBe(true);
  });

  it("gives an asset's HEAD the same encoding and Vary as its GET", async () => {
    const { path } = entryAsset();
    for (const accept of ["br", "gzip", "identity"]) {
      const get = await send(path, { headers: { "accept-encoding": accept } });
      const head = await send(path, { method: "HEAD", headers: { "accept-encoding": accept } });
      expect(head.status, accept).toBe(200);
      expect(head.headers["content-encoding"], accept).toBe(get.headers["content-encoding"]);
      expect(head.headers.vary, accept).toBe(get.headers.vary);
      expect(head.body.length, accept).toBe(0);
    }
  });

  it("answers an overlong Accept-Encoding uncompressed, still varying on it", async () => {
    // A valid header that accepts gzip, longer than MAX_ACCEPT_ENCODING (256) only once its two
    // lines are joined: Effect would compress it, the guard answers before Effect parses it.
    const names = Array.from({ length: 30 }, (_, i) => `x-encoding-${i}`);
    const lines = [`gzip, ${names.slice(0, 15).join(", ")}`, names.slice(15).join(", ")];
    expect(lines.every((line) => line.length <= 256)).toBe(true);
    expect(lines.join(", ").length).toBeGreaterThan(256);
    const { path, bytes } = entryAsset();
    for (const target of [path, "/docs/relay"]) {
      const answer = await send(target, { headers: { "accept-encoding": lines } });
      expect(answer.status, target).toBe(200);
      expect(answer.headers["content-encoding"], target).toBeUndefined();
      expect(variesOnEncoding(answer), target).toBe(true);
      if (target === path) {
        expect(answer.body.equals(bytes)).toBe(true);
      }
    }
  });

  it("never compresses /graphql", async () => {
    const query = getRequest(searchQuery).params;
    const answer = await send("/graphql", {
      method: "POST",
      headers: {
        "accept-encoding": "br, gzip",
        "content-type": "application/json",
        accept: "application/graphql-response+json",
      },
      body: JSON.stringify({
        documentId: query.id,
        operationName: query.name,
        variables: { query: "relay" },
      }),
    });
    expect(answer.status).toBe(200);
    expect(answer.body.length).toBeGreaterThan(1024);
    expect(answer.headers["content-encoding"]).toBeUndefined();
  });
});

/** The compiler asset and its `.br`. */
const compilerAsset = () => precompressedAsset(/^compiler-[\w-]+\.js$/);

/** The precompressed assets (docs/plan.html P4, and "Faster everywhere", S7): one of each kind. */
const PRECOMPRESSED_ASSETS = [
  ["the compiler", /^compiler-[\w-]+\.js$/],
  ["the entry script", /^entry\.client-.*\.js$/],
  ["a stylesheet", /\.css$/],
] as const;

describe("the precompressed compiler", () => {
  it("reads whether a request takes br as Effect's compression does", () => {
    for (const [header, expected] of [
      ["br", true],
      ["gzip, deflate, br, zstd", true],
      ["BR;Q=0.5", true],
      ["*", true],
      ["gzip, *;q=0.1", true],
      ["br;q=0, *", false],
      ["*;q=0", false],
      ["gzip", false],
      ["br;q=2", false],
      ["br, ???", false],
      [undefined, false],
      [`br, ${"x".repeat(300)}`, false],
    ] as const) {
      expect(acceptsBrotli(header), String(header)).toBe(expected);
    }
  });

  it("compresses the compiler on the fly when the build has no .br", async () => {
    // A static root holding only the compiler asset, without its .br.
    const { path, bytes } = compilerAsset();
    const root = mkdtempSync(join(tmpdir(), "docs-no-br-"));
    mkdirSync(join(root, "assets"));
    writeFileSync(join(root, path), bytes);
    const bare = await serve({ staticRoot: root });
    try {
      const answer = await send(path, { headers: { "accept-encoding": "br" } }, bare.origin);
      expect(answer.status).toBe(200);
      expect(answer.headers["content-encoding"]).toBe("br");
      expect(decoded(answer).equals(bytes)).toBe(true);
    } finally {
      await bare.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe.each(PRECOMPRESSED_ASSETS)("%s, precompressed", (_asset, pattern) => {
  it("sends the build's .br to br and *, with the asset's type, weak ETag and caching", async () => {
    const { path, bytes, brotli } = precompressedAsset(pattern);
    const plain = await send(path);
    expect(plain.status).toBe(200);
    expect(plain.body.equals(bytes)).toBe(true);
    for (const accept of ["br", "*", BROWSER]) {
      for (const method of ["GET", "HEAD"]) {
        const answer = await send(path, { method, headers: { "accept-encoding": accept } });
        const label = `${method}, Accept-Encoding: ${accept}`;
        expect(answer.status, label).toBe(200);
        expect(answer.headers["content-encoding"], label).toBe("br");
        expect(answer.headers["content-length"], label).toBe(String(brotli.length));
        expect(answer.headers["content-type"], label).toBe(plain.headers["content-type"]);
        expect(answer.headers.etag, label).toBe(plain.headers.etag);
        expect(answer.headers["cache-control"], label).toBe(IMMUTABLE);
        expect(variesOnEncoding(answer), label).toBe(true);
        if (method === "GET") {
          expect(answer.body.equals(brotli), label).toBe(true);
          expect(brotliDecompressSync(answer.body).equals(bytes), label).toBe(true);
        } else {
          expect(answer.body.length, label).toBe(0);
        }
      }
    }
  });

  it("answers everything else as for any asset", async () => {
    const { path, bytes, brotli } = precompressedAsset(pattern);
    const { etag } = (await send(path)).headers;
    // Effect's own choice, on the fly: `*` without br is zstd.
    for (const [accept, encoding] of [
      ["gzip", "gzip"],
      ["br;q=0, *", "zstd"],
      ["identity", undefined],
    ] as const) {
      const answer = await send(path, { headers: { "accept-encoding": accept } });
      const label = `Accept-Encoding: ${accept}`;
      expect(answer.status, label).toBe(200);
      expect(answer.headers["content-encoding"], label).toBe(encoding);
      expect(decoded(answer).equals(bytes), label).toBe(true);
    }
    const ranged = await send(path, { headers: { "accept-encoding": "br", range: "bytes=0-99" } });
    expect(ranged.status).toBe(206);
    expect(ranged.headers["content-encoding"]).toBeUndefined();
    expect(ranged.body.equals(bytes.subarray(0, 100))).toBe(true);
    const revalidated = await send(path, {
      headers: { "accept-encoding": "br", "if-none-match": etag ?? "" },
    });
    expect(revalidated.status).toBe(304);
    expect(revalidated.body.length).toBe(0);
    // An Accept-Encoding longer than MAX_ACCEPT_ENCODING: uncompressed, whatever it accepts.
    const long = `br, ${Array.from({ length: 60 }, (_, i) => `x-${String(i)}`).join(", ")}`;
    expect(long.length).toBeGreaterThan(256);
    const overlong = await send(path, { headers: { "accept-encoding": long } });
    expect(overlong.headers["content-encoding"]).toBeUndefined();
    expect(overlong.body.equals(bytes)).toBe(true);
    expect(brotli.length).toBeLessThan(bytes.length);
  });
});
