// The site's browser tests this app does not run, each with its reason (docs/plan.html, "The docs
// site on Vessel", decision 6). Each milestone shortens the list; what stays at the end of V3 is a
// difference of Vessel's, which V4's comparison reports.

const AXE = "axe: no serious or critical violation";

/** Tests by a part of their full title. */
export const EXCLUDED: ReadonlyArray<{ readonly title: string; readonly reason: string }> = [
  { title: `${AXE} /playground`, reason: "the playground comes in V3" },
  { title: `${AXE} /compile`, reason: "the compile page comes in V3" },
];
