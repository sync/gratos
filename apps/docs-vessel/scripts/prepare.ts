// What Vessel's bundler cannot make itself, written before each type check, build and dev start
// (all of it gitignored):
// - public/: the favicon, and each page's markdown at /docs/<slug>.md. Vessel serves public/ as it
//   is, and refuses a file named `server.*` there: app/docs/server.md/route.ts serves that page's.
// - lib/generated/: Gratos' version, since Vessel has no build constants of our own, and Grats'
//   licence, since its bundler has no `?raw`.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

import { readIndex } from "../../docs/src/services/Content.ts";

const root = new URL("../", import.meta.url);
const docs = new URL("../docs/", root);

rmSync(new URL("public", root), { recursive: true, force: true });
mkdirSync(new URL("public/docs", root), { recursive: true });
cpSync(new URL("public/favicon.svg", docs), new URL("public/favicon.svg", root));
for (const { slug } of readIndex().pages) {
  if (slug !== "server") {
    cpSync(new URL(`content/${slug}.md`, docs), new URL(`public/docs/${slug}.md`, root));
  }
}

const manifest: unknown = JSON.parse(
  readFileSync(new URL("../../packages/gratos/package.json", root), "utf8"),
);
const version =
  typeof manifest === "object" && manifest !== null && "version" in manifest
    ? String(manifest.version)
    : "";
mkdirSync(new URL("lib/generated", root), { recursive: true });
writeFileSync(
  new URL("lib/generated/license.ts", root),
  `/** Grats' licence (scripts/prepare.ts). */\nexport const GRATS_LICENSE = ${JSON.stringify(
    readFileSync(new URL("../../packages/gratos/LICENSE", root), "utf8"),
  )};\n`,
);
writeFileSync(
  new URL("lib/generated/version.ts", root),
  `/** Gratos' version (scripts/prepare.ts). */\nexport const VERSION = ${JSON.stringify(version)};\n`,
);
