// Where the production host finds its build (src/host/buildDirectory.ts): apps/docs/build by
// default, else DOCS_BUILD_DIR (a filesystem path), both read as file URLs that keep a space in a
// directory's name as it is (a URL's pathname is percent-encoded: read again as a path, its %20
// would be encoded twice).
import { fileURLToPath, pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";

import { buildDirectory } from "../src/host/buildDirectory.ts";

const appRoot = pathToFileURL("/srv/with space/apps/docs/");

describe("buildDirectory", () => {
  it("is apps/docs/build by default, under a path with a space", () => {
    const dir = buildDirectory(undefined, appRoot);
    expect(fileURLToPath(new URL("client", dir))).toBe("/srv/with space/apps/docs/build/client");
    expect(fileURLToPath(new URL("server/index.js", dir))).toBe(
      "/srv/with space/apps/docs/build/server/index.js",
    );
  });

  it("is DOCS_BUILD_DIR when set, a filesystem path, with or without its last slash", () => {
    for (const override of ["/tmp/next build", "/tmp/next build/"]) {
      expect(fileURLToPath(new URL("client", buildDirectory(override, appRoot)))).toBe(
        "/tmp/next build/client",
      );
    }
  });
});
