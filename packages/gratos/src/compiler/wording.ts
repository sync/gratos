// The product's name and links in the compiler's messages (docs/plan.html, "Gratos names"). The
// vendored messages (src/compiler/Errors.ts, Extractor.ts, utils/helpers.ts,
// validations/validateSemanticNullability.ts) read wording() when they build a message, never at
// module load, so withUpstreamWording can give them upstream's words.
//
// withUpstreamWording is an internal switch, not a config option, as libraryImport: "grats" is in
// the vendored fixture suites: it keeps the vendored snapshots, which quote upstream's messages,
// byte for byte. Gratos' own fixtures and every shipped path use Gratos' wording.

/** What a message names: the compiler, where to report a bug, and the pages it links to. */
export interface Wording {
  readonly name: string;
  readonly issueUrl: string;
  readonly docs: {
    readonly mergedInterfaces: string;
    readonly parameterProperties: string;
    readonly commentSyntax: string;
  };
}

/** Gratos' wording: every shipped path. Its doc links are checked by apps/docs/test. */
export const GRATOS_WORDING: Wording = {
  name: "Gratos",
  issueUrl: "https://github.com/sync/gratos/issues",
  docs: {
    mergedInterfaces: "https://gratos.dev/docs/interfaces#merged-interfaces",
    parameterProperties: "https://gratos.dev/docs/fields#class-based-fields",
    commentSyntax: "https://gratos.dev/docs/comment-syntax",
  },
};

/** Upstream Grats' wording (v0.0.36), as its fixture snapshots quote it. */
export const UPSTREAM_WORDING: Wording = {
  name: "Grats",
  issueUrl: "https://github.com/captbaritone/grats/issues",
  docs: {
    mergedInterfaces: "https://grats.capt.dev/docs/docblock-tags/interfaces/#merged-interfaces",
    parameterProperties: "https://grats.capt.dev/docs/docblock-tags/fields#class-based-fields",
    commentSyntax: "https://grats.capt.dev/docs/getting-started/comment-syntax",
  },
};

let current: Wording = GRATOS_WORDING;

/** The wording in effect: Gratos', unless inside withUpstreamWording. */
export const wording = (): Wording => current;

/**
 * Internal, for the vendored fixture suites: runs `f` (synchronous) with upstream's wording, and
 * restores the previous wording afterwards, even when `f` throws.
 *
 * @internal
 */
export const withUpstreamWording = <A>(f: () => A): A => {
  const previous = current;
  current = UPSTREAM_WORDING;
  try {
    return f();
  } finally {
    current = previous;
  }
};
