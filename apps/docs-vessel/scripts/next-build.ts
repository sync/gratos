// Makes "the next build" of this app, for the deploy tests (e2e/deploy.spec.ts), as
// apps/docs/scripts/next-build.ts does for the site's own host: what a deploy changes for a page
// already open in a tab. Every persisted operation has a new documentId, so the new server refuses
// the page's own, and each script that holds one has a new name, so the page's own is missing.
//
//   node scripts/next-build.ts      (after vessel:build)
//
// It copies both apps' sources into build-next/ (gitignored), beside links to their node_modules,
// changes the ids there, and has Vessel build that copy. `vessel start` then runs in
// build-next/apps/docs-vessel.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { persistedDocuments } from "../../docs/src/host/persisted.ts";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const out = fileURLToPath(new URL("../build-next/", import.meta.url));

const copied = [
  "tsconfig.base.json",
  "apps/docs/app",
  "apps/docs/src",
  "apps/docs/package.json",
  "apps/docs-vessel/app",
  "apps/docs-vessel/lib",
  "apps/docs-vessel/public",
  "apps/docs-vessel/package.json",
  "apps/docs-vessel/tsconfig.json",
];

rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const path of copied) {
  cpSync(join(repo, path), join(out, path), { recursive: true });
}
for (const app of ["apps/docs", "apps/docs-vessel"]) {
  symlinkSync(join(repo, app, "node_modules"), join(out, app, "node_modules"));
}

const generated = join(out, "apps/docs/src/generated");
const documentsFile = join(generated, "persisted-documents.json");
const documents = persistedDocuments(documentsFile);
const next = new Map(
  Object.keys(documents).map((id) => [
    id,
    createHash("sha256").update(`next:${id}`).digest("hex").slice(0, id.length),
  ]),
);
const ids = new RegExp([...next.keys()].join("|"), "g");
const artifacts = join(generated, "relay");
for (const file of [
  documentsFile,
  ...readdirSync(artifacts, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".graphql.ts"))
    .map((name) => join(artifacts, name)),
]) {
  writeFileSync(
    file,
    readFileSync(file, "utf8").replaceAll(ids, (id) => next.get(id) ?? id),
  );
}

const built = spawnSync(
  process.execPath,
  [join(repo, "apps/docs-vessel/node_modules/vessel-react/bin/vessel.mjs"), "build"],
  { cwd: join(out, "apps/docs-vessel"), stdio: "inherit" },
);
process.exitCode = built.status ?? 1;
