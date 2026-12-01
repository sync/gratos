import type { Config } from "@react-router/dev/config";

export default {
  appDirectory: "app",
  buildDirectory: "build",
  ssr: true,
  // Every route is in the page's manifest from the first load (the site has a handful): no lazy
  // route discovery. A route discovered lazily could miss a deploy's change of build, and React
  // Router's own reload for it would skip the app's guard (app/reload.ts): no fresh document, no
  // once-per-build limit, no notice (docs/plan.html D8).
  routeDiscovery: { mode: "initial" },
} satisfies Config;
