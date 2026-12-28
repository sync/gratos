// The services the resolvers run on, as each host builds them (src/host/app.ts, the Vessel app).
import { Layer } from "effect";

import type { Services } from "../graphql.ts";
import { Content } from "../services/Content.ts";
import { Probe } from "../services/Probe.ts";
import { SearchGate, SearchIndex } from "../services/SearchIndex.ts";

/**
 * The services the resolvers run on: a recording Probe, and a search index whose second stage a
 * test can hold (SearchIndex.gated, its gate served at /__search-gate), only when `probe` is on
 * (DOCS_PROBE=1); else a Probe that keeps nothing, and the plain index. The index is built once,
 * here, from the content index. A test builds its own (its own content index, or its own Probe).
 */
export const defaultServices = (options: { readonly probe: boolean }): Layer.Layer<Services> =>
  servicesWith({ probe: options.probe, content: Content.layer });

/** The services over `content`, as defaultServices builds them. */
export const servicesWith = (options: {
  readonly probe: boolean;
  readonly content: Layer.Layer<Content>;
}): Layer.Layer<Services> =>
  Layer.mergeAll(
    options.probe ? SearchIndex.gated : SearchIndex.layer,
    options.probe ? Probe.layer : Probe.noop,
  ).pipe(Layer.provideMerge(Layer.mergeAll(options.content, SearchGate.layer)));
