// The production host's build directory (src/host.ts): apps/docs/build, or DOCS_BUILD_DIR (the
// deploy test's next build, scripts/next-build.ts). The default stays a URL from the app's root:
// its pathname is percent-encoded, so turning it into a path and back would encode a space twice.
import { pathToFileURL } from "node:url";

/** The build directory as a file URL ending in `/`: `override` (a filesystem path), or build/. */
export const buildDirectory = (override: string | undefined, appRoot: URL): URL =>
  override === undefined ? new URL("build/", appRoot) : pathToFileURL(`${override}/`);
