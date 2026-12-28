// The site's browser tests this app does not run, each with its reason (docs/plan.html, "The docs
// site on Vessel", decision 6): a difference of Vessel's, which V4's comparison reports.

const SPELLING = "Vessel matches an address in its own case, and refuses one with an empty segment";

/** Tests by a part of their full title. */
export const EXCLUDED: ReadonlyArray<{ readonly title: string; readonly reason: string }> = [
  { title: "the page is the same at /Compile", reason: SPELLING },
  { title: "the page is the same at /compile//", reason: SPELLING },
];
