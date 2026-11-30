import { index, route } from "@react-router/dev/routes";
import type { RouteConfig } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("docs/:slug", "routes/page.tsx"),
  route("changelog", "routes/changelog.tsx"),
  route("license", "routes/license.tsx"),
  route("search", "routes/search.tsx"),
  route("demo/:slug", "routes/demo.tsx"),
  route("live", "routes/live.tsx"),
] satisfies RouteConfig;
