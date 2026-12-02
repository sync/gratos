// Makes "the next build" of the site from a build, for the deploy test (docs/plan.html D8; the
// browser test e2e/deploy.spec.ts): what a deploy changes for a page already open in a tab.
//
//   node scripts/next-build.ts build src/generated/persisted-documents.json build-next
//
// <out dir> must be inside apps/docs (build-next/, gitignored): the server build leaves its
// packages external, and resolves them from the app's node_modules.
//
// It copies the build to <out dir>/build and, in the copy:
// - renames every hashed JavaScript chunk of build/client/assets (a new hash of the same length),
//   and rewrites every reference to it, in the client chunks and in the server build, and deletes
//   the precompressed compiler (scripts/precompress.ts), which would keep the old name;
// - gives the build a new React Router manifest version;
// - gives every persisted operation a new documentId, in the chunks and the server build alike,
//   and writes the map the new server trusts to <out dir>/persisted-documents.json.
// A page of the first build then asks the new server for chunks it no longer has and sends ids it
// no longer trusts. The new server runs it with DOCS_BUILD_DIR=<out dir>/build and
// DOCS_PERSISTED_DOCUMENTS=<out dir>/persisted-documents.json (src/host.ts).
import { createHash } from "node:crypto";
import {
  cpSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { persistedDocuments } from "../src/host/persisted.ts";

const [buildDir, documentsFile, outDir] = process.argv.slice(2);
if (buildDir === undefined || documentsFile === undefined || outDir === undefined) {
  process.stderr.write(
    "Usage: node scripts/next-build.ts <build dir> <persisted-documents.json> <out dir>\n",
  );
  process.exit(2);
}

const digest = (text: string): string => createHash("sha256").update(`next:${text}`).digest("hex");

/** A new hash of `hash`'s length and alphabet (hex stays hex; Rolldown's base64url stays so). */
const nextHash = (hash: string): string => {
  const hex = /^[0-9a-f]+$/.test(hash);
  const source = hex
    ? digest(hash)
    : createHash("sha256").update(`next:${hash}`).digest("base64url");
  return source.slice(0, hash.length);
};

const out = join(outDir, "build");
rmSync(outDir, { recursive: true, force: true });
cpSync(buildDir, out, { recursive: true });

/** Every file below `dir`. */
const files = (dir: string): Array<string> =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });

/** old -> new, for every string the copy rewrites. */
const replacements = new Map<string, string>();

// The chunks: `<name>-<hash>.js`, the hash after the last dash.
const assets = join(out, "client", "assets");
// The precompressed compiler (scripts/precompress.ts) would keep its old name: the next build
// compresses its renamed compiler on the fly instead.
for (const name of readdirSync(assets).filter((file) => file.endsWith(".br"))) {
  rmSync(join(assets, name));
}
for (const name of readdirSync(assets)) {
  const match = /^(.*)-([A-Za-z0-9_-]{8})\.js$/.exec(name);
  if (match === null) {
    continue;
  }
  const [, stem = "", hash = ""] = match;
  const renamed = `${stem}-${nextHash(hash)}.js`;
  renameSync(join(assets, name), join(assets, renamed));
  replacements.set(name, renamed);
}

// The manifest version, in its file name (renamed above) and as a value.
const manifest = readdirSync(assets).find((name) => name.startsWith("manifest-"));
const version = /"version":"([^"]+)"/.exec(
  manifest === undefined ? "" : readFileSync(join(assets, manifest), "utf8"),
)?.[1];
if (version === undefined) {
  throw new Error("No React Router manifest version found in the build.");
}
replacements.set(`"version":"${version}"`, `"version":"${nextHash(version)}"`);
replacements.set(`"version": "${version}"`, `"version": "${nextHash(version)}"`);

// The documentIds.
const documents = persistedDocuments(documentsFile);
const nextDocuments: Record<string, string> = {};
for (const [id, text] of Object.entries(documents)) {
  const renamed = digest(id);
  replacements.set(id, renamed);
  nextDocuments[renamed] = text;
}

const pattern = new RegExp(
  [...replacements.keys()]
    .map((key) => key.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`))
    .join("|"),
  "g",
);
let rewritten = 0;
for (const file of files(out)) {
  if (!/\.(?:js|css|html|json|map)$/.test(file)) {
    continue;
  }
  const text = readFileSync(file, "utf8");
  const next = text.replaceAll(pattern, (found) => replacements.get(found) ?? found);
  if (next !== text) {
    writeFileSync(file, next);
    rewritten += 1;
  }
}
writeFileSync(
  join(outDir, "persisted-documents.json"),
  `${JSON.stringify(nextDocuments, null, 2)}\n`,
);
process.stdout.write(
  `Wrote ${out}: ${replacements.size} strings replaced in ${rewritten} files, version ${version} -> ${nextHash(version)}.\n`,
);
