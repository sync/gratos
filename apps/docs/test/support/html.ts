// Reads what React Router serialized into a document: the loader data its scripts enqueue
// (turbo-stream), decoded with React Router's own decoder.
import { Predicate } from "effect";
import { UNSAFE_decodeViaTurboStream } from "react-router";

/** What a route's loader returned into a document: each payload as JSON text. */
export interface PreloadedInHtml {
  readonly key: string;
  readonly variables: string;
  readonly payloads: Array<string>;
  /** Whether a deferred fragment or a stream of the response failed. */
  readonly hadFailures: boolean;
}

/**
 * The payloads the loader of `route` (routes/demo by default, the incremental-delivery demo)
 * serialized into `html`.
 */
export const preloadedOf = async (
  html: string,
  route = "routes/demo",
): Promise<PreloadedInHtml> => {
  const chunks = [...html.matchAll(/streamController\.enqueue\(("(?:[^"\\]|\\.)*")\)/g)].map(
    (match): string => {
      const literal: unknown = JSON.parse(match[1] ?? '""');
      return typeof literal === "string" ? literal : "";
    },
  );
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  const decoded = await UNSAFE_decodeViaTurboStream(stream, globalThis);
  await decoded.done;
  const { value } = decoded;
  const loaderData = Predicate.hasProperty(value, "loaderData") ? value.loaderData : undefined;
  const page = Predicate.hasProperty(loaderData, route) ? loaderData[route] : undefined;
  const preloaded = Predicate.hasProperty(page, "preloaded") ? page.preloaded : undefined;
  if (
    !Predicate.hasProperty(preloaded, "key") ||
    typeof preloaded.key !== "string" ||
    !Predicate.hasProperty(preloaded, "variables") ||
    !Predicate.hasProperty(preloaded, "payloads") ||
    !Array.isArray(preloaded.payloads)
  ) {
    throw new Error(`The document holds no preloaded query from ${route}.`);
  }
  return {
    key: preloaded.key,
    variables: JSON.stringify(preloaded.variables),
    payloads: preloaded.payloads.map((payload: unknown) => JSON.stringify(payload)),
    hadFailures: Predicate.hasProperty(preloaded, "hadFailures") && preloaded.hadFailures === true,
  };
};
