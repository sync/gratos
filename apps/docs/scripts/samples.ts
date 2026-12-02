// Runs the gratos CLI on every model sample of the docs (content/samples/<name>/, each with the
// `gratos` config in its tsconfig.json), so each one's generated schema (generated/schema.graphql,
// and generated/schema.ts) is what the CLI writes. The pages show that schema beside the sample,
// and test/content.test.ts checks both. It also runs it on the compile playground's examples
// (content/compile-examples/<name>/, docs/plan.html "A compile playground", P3), whose config is
// the playground's (`"gratos": {}`), so their schema.graphql and schema.ts, beside models.ts, are
// what the page shows; it then packs each example (its models.ts and those two files) into
// src/generated/compile-examples.json, which the page imports. `--check` passes the CLI's own
// --check, and compares that file with what it would write: it writes nothing, and fails when a
// sample's or an example's generated files, or the packed examples, are stale. The samples run a few at a time (one CLI
// process each), and each one's output is printed whole once it finishes.
import { execFile } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { Predicate } from "effect";

const appRoot = new URL("../", import.meta.url);
const samplesDir = new URL("content/samples/", appRoot);
const examplesDir = new URL("content/compile-examples/", appRoot);
const gratos = fileURLToPath(new URL("node_modules/.bin/gratos", appRoot));
const packedExamples = new URL("src/generated/compile-examples.json", appRoot);

const directoryNames = (dir: URL): Array<string> =>
  readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted();

/** The model samples' directory names. */
export const sampleNames = (): Array<string> => directoryNames(samplesDir);

/** The compile playground's examples' directory names. */
export const compileExampleNames = (): Array<string> => directoryNames(examplesDir);

const run = promisify(execFile);

/** Runs the CLI on one sample or example (`dir`, its directory): its output, and whether it failed. */
const compile = async (dir: URL, check: boolean) => {
  const name = fileURLToPath(dir);
  const tsconfig = fileURLToPath(new URL("tsconfig.json", dir));
  if (!check && dir.href.startsWith(samplesDir.href)) {
    mkdirSync(new URL("generated/", dir), { recursive: true });
  }
  try {
    const { stdout, stderr } = await run(
      gratos,
      [...(check ? ["--check"] : []), "--tsconfig", tsconfig],
      { cwd: fileURLToPath(appRoot) },
    );
    return { output: `${stdout}${stderr}`, failed: false };
  } catch (error) {
    const text = (key: "stdout" | "stderr") =>
      Predicate.hasProperty(error, key) && typeof error[key] === "string" ? error[key] : "";
    return { output: `${name}:\n${text("stdout")}${text("stderr")}`, failed: true };
  }
};

/** The examples as the page reads them: each one's source and the files the CLI wrote for it. */
const packExamples = (): string =>
  `${JSON.stringify(
    compileExampleNames().map((name) => {
      const read = (file: string) => readFileSync(new URL(`${name}/${file}`, examplesDir), "utf8");
      return {
        name,
        source: read("models.ts"),
        files: ["schema.graphql", "schema.ts"].map((path) => ({ path, content: read(path) })),
      };
    }),
    null,
    2,
  )}\n`;

if (import.meta.main) {
  const check = process.argv.includes("--check");
  const queue = [
    ...sampleNames().map((name) => new URL(`${name}/`, samplesDir)),
    ...compileExampleNames().map((name) => new URL(`${name}/`, examplesDir)),
  ];
  const worker = async (): Promise<boolean> => {
    let failed = false;
    for (let dir = queue.shift(); dir !== undefined; dir = queue.shift()) {
      const result = await compile(dir, check);
      (result.failed ? process.stderr : process.stdout).write(result.output);
      failed ||= result.failed;
    }
    return failed;
  };
  const workers = Array.from({ length: Math.max(1, availableParallelism() - 1) }, worker);
  if ((await Promise.all(workers)).some(Boolean)) {
    process.exitCode = 1;
  } else if (!check) {
    writeFileSync(packedExamples, packExamples());
  } else if (readFileSync(packedExamples, "utf8") !== packExamples()) {
    process.stderr.write("src/generated/compile-examples.json is stale: run pnpm codegen\n");
    process.exitCode = 1;
  }
}
