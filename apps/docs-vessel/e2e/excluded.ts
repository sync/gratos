// The site's browser tests this app does not run, each with its reason (docs/plan.html, "The docs
// site on Vessel", decision 6). Each milestone shortens the list; what stays at the end of V3 is a
// difference of Vessel's, which V4's comparison reports.

const CHANGELOG = "the changelog comes in V2";
const SEARCH = "the search page comes in V2";
const AXE = "axe: no serious or critical violation";

/** Tests by a part of their full title. */
export const EXCLUDED: ReadonlyArray<{ readonly title: string; readonly reason: string }> = [
  { title: "the changelog hydrates with every streamed entry in place", reason: CHANGELOG },
  {
    title: "a client navigation renders each streamed entry after the one before",
    reason: CHANGELOG,
  },
  { title: "a pending navigation to another route keeps the current page too", reason: CHANGELOG },
  { title: "the changelog streams its entries on a client navigation", reason: CHANGELOG },
  { title: `${AXE} /changelog`, reason: CHANGELOG },
  { title: `${AXE} /license`, reason: "the licence comes in V2" },
  { title: `${AXE} /search`, reason: SEARCH },
  { title: `${AXE} /playground`, reason: "the playground comes in V3" },
  { title: `${AXE} /compile`, reason: "the compile page comes in V3" },
  {
    title: "the stages render in order, and the ranked results are the search page's",
    reason: SEARCH,
  },
  { title: "the palette works from the keyboard", reason: SEARCH },
  { title: "See all names a number only once it is the search page's", reason: SEARCH },
  { title: "the header's Search is a link to /search without JavaScript", reason: SEARCH },
  { title: "/search works without JavaScript", reason: SEARCH },
  { title: "/search hydrates without a request", reason: SEARCH },
];
