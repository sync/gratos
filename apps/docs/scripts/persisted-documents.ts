// The map of trusted documents (src/generated/persisted-documents.json, docs/plan.html D1):
// relay-compiler's persist step writes it (persistConfig, SHA256), and the server runs only its
// documents (trustedDocuments()). relay-compiler merges into an existing map, so an operation
// removed from the app would stay trusted; `pnpm relay` therefore runs this script first, which
// writes an empty map, then `relay-compiler --repersist`, which persists every operation again
// (it would otherwise skip the unchanged ones, whose ids it reads from their artifacts).
//
// `--check` writes nothing and fails when the map is stale: its ids must be exactly the
// operations' ids (the `@relayRequestID` of each artifact in src/generated/relay/), and each id
// must be the SHA-256 of its text. With `relay-compiler --validate`, which checks the artifacts
// against the sources, that is the whole read-only check (relay:check).
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

import { Schema } from "effect";

const root = new URL("../", import.meta.url);
const target = new URL("src/generated/persisted-documents.json", root);
const artifacts = new URL("src/generated/relay/", root);

const fail = (message: string): never => {
  process.stderr.write(
    `${target.pathname}: ${message} Run \`pnpm codegen\` at the repo root, or \`pnpm relay\` in apps/docs.\n`,
  );
  process.exit(1);
};

if (!process.argv.includes("--check")) {
  writeFileSync(target, "{}\n");
  process.exit(0);
}

if (!existsSync(target)) {
  fail("missing.");
}
const decode = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
);
let documents: Readonly<Record<string, string>> = {};
try {
  documents = decode(readFileSync(target, "utf8"));
} catch {
  fail("not a JSON object of id to document text.");
}

/** The ids of the operations relay-compiler persisted, from their artifacts. */
const operationIds = readdirSync(artifacts)
  .filter((name) => name.endsWith(".graphql.ts"))
  .flatMap((name) => {
    const match = /^\/\/ @relayRequestID (\S+)$/m.exec(
      readFileSync(new URL(name, artifacts), "utf8"),
    );
    return match?.[1] === undefined ? [] : [match[1]];
  })
  .toSorted();

const ids = Object.keys(documents).toSorted();
const missing = operationIds.filter((id) => !ids.includes(id));
const extra = ids.filter((id) => !operationIds.includes(id));
if (missing.length > 0 || extra.length > 0) {
  fail(
    `stale (missing: ${missing.join(", ") || "none"}; not an operation: ${extra.join(", ") || "none"}).`,
  );
}
for (const [id, text] of Object.entries(documents)) {
  if (createHash("sha256").update(text).digest("hex") !== id) {
    fail(`the text of ${id} is not the one its id was hashed from.`);
  }
}
