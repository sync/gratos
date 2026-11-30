// Runs the gratos CLI on every model sample of the docs (content/samples/<name>/, each with the
// `grats` config in its tsconfig.json), so each one's generated schema (generated/schema.graphql,
// and generated/schema.ts) is what the CLI writes. The pages show that schema beside the sample,
// and test/content.test.ts checks both. `--check` passes the CLI's own --check: it writes nothing,
// and fails when a sample's generated files are stale.
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync } from "node:fs";

const appRoot = new URL("../", import.meta.url);
const samplesDir = new URL("content/samples/", appRoot);
const gratos = new URL("node_modules/.bin/gratos", appRoot).pathname;

/** The model samples' directory names. */
export const sampleNames = (): Array<string> =>
  readdirSync(samplesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted();

if (import.meta.main) {
  const check = process.argv.includes("--check");
  for (const name of sampleNames()) {
    const tsconfig = new URL(`${name}/tsconfig.json`, samplesDir).pathname;
    if (!check) {
      mkdirSync(new URL(`${name}/generated/`, samplesDir), { recursive: true });
    }
    execFileSync(gratos, [...(check ? ["--check"] : []), "--tsconfig", tsconfig], {
      cwd: appRoot.pathname,
      stdio: "inherit",
    });
  }
}
