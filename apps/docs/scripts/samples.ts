// Runs the gratos CLI on every model sample of the docs (content/samples/<name>/, each with the
// `gratos` config in its tsconfig.json), so each one's generated schema (generated/schema.graphql,
// and generated/schema.ts) is what the CLI writes. The pages show that schema beside the sample,
// and test/content.test.ts checks both. `--check` passes the CLI's own --check: it writes nothing,
// and fails when a sample's generated files are stale. The samples run a few at a time (one CLI
// process each), and each one's output is printed whole once it finishes.
import { execFile } from "node:child_process";
import { mkdirSync, readdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { Predicate } from "effect";

const appRoot = new URL("../", import.meta.url);
const samplesDir = new URL("content/samples/", appRoot);
const gratos = fileURLToPath(new URL("node_modules/.bin/gratos", appRoot));

/** The model samples' directory names. */
export const sampleNames = (): Array<string> =>
  readdirSync(samplesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted();

const run = promisify(execFile);

/** Runs the CLI on one sample: its output, and whether it failed. */
const compile = async (name: string, check: boolean) => {
  const tsconfig = fileURLToPath(new URL(`${name}/tsconfig.json`, samplesDir));
  if (!check) {
    mkdirSync(new URL(`${name}/generated/`, samplesDir), { recursive: true });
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

if (import.meta.main) {
  const check = process.argv.includes("--check");
  const queue = sampleNames();
  const worker = async (): Promise<boolean> => {
    let failed = false;
    for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
      const result = await compile(name, check);
      (result.failed ? process.stderr : process.stdout).write(result.output);
      failed ||= result.failed;
    }
    return failed;
  };
  const workers = Array.from({ length: Math.max(1, availableParallelism() - 1) }, worker);
  if ((await Promise.all(workers)).some(Boolean)) {
    process.exitCode = 1;
  }
}
