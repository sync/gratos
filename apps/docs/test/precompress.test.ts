// scripts/precompress.ts on a client build of its own (docs/plan.html "Faster everywhere", S7):
// which assets get a `.br`, and which do not. test/compiler.test.ts checks the real build's.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { brotliDecompressSync } from "node:zlib";

import { afterEach, describe, expect, it } from "vitest";

import { compressAsset, precompressClient } from "../scripts/precompress.ts";

const script = join(import.meta.dirname, "..", "scripts", "precompress.ts");
const run = promisify(execFile);

const builds: Array<string> = [];
afterEach(() => {
  for (const build of builds.splice(0)) {
    rmSync(build, { recursive: true, force: true });
  }
});

/** A client build holding `files` under assets/; returns its assets directory. */
const build = (files: Readonly<Record<string, string | Buffer>>) => {
  const root = mkdtempSync(join(tmpdir(), "docs-precompress-"));
  builds.push(root);
  const assets = join(root, "assets");
  mkdirSync(assets);
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(assets, name), content);
  }
  return { root, assets };
};

const text = (bytes: number) =>
  "export const x = 1;\n".repeat(Math.ceil(bytes / 20)).slice(0, bytes);

describe("precompress", () => {
  it("writes a smaller .br for each script and stylesheet worth it, and no other", async () => {
    const { root, assets } = build({
      "compiler-abc.js": text(4096),
      "entry-def.js": text(2048),
      "site-ghi.css": `${"body { color: red; }\n".repeat(100)}`,
      // Under 1 KiB, though brotli would shrink it: none.
      "tiny-jkl.js": text(800),
      // Does not shrink: none.
      "noise-mno.js": randomBytes(4096),
      // Not a script or a stylesheet: none.
      "font-pqr.woff2": text(4096),
      // Left by an earlier run, for assets that no longer get one.
      "tiny-jkl.js.br": "stale",
      "noise-mno.js.br": "stale",
    });
    await run(process.execPath, [script, root]);
    for (const name of ["compiler-abc.js", "entry-def.js", "site-ghi.css"]) {
      const source = readFileSync(join(assets, name));
      const brotli = readFileSync(join(assets, `${name}.br`));
      expect(brotli.length, name).toBeLessThan(source.length);
      expect(brotliDecompressSync(brotli).equals(source), name).toBe(true);
    }
    for (const name of ["tiny-jkl.js", "noise-mno.js", "font-pqr.woff2"]) {
      expect(existsSync(join(assets, `${name}.br`)), name).toBe(false);
    }
  });

  it("requires the compiler's .br, whatever the compiler's size", async () => {
    const small = build({ "compiler-abc.js": text(200) });
    await run(process.execPath, [script, small.root]);
    expect(existsSync(join(small.assets, "compiler-abc.js.br"))).toBe(true);
    const noise = build({ "compiler-abc.js": randomBytes(4096) });
    await expect(run(process.execPath, [script, noise.root])).rejects.toThrow(
      "Brotli does not make compiler-abc.js smaller",
    );
    await expect(run(process.execPath, [script, build({}).root])).rejects.toThrow(
      "Expected one compiler asset",
    );
  });

  it("reuses a compiler .br compressed ahead of time only when the bytes are equal", async () => {
    const compilerSource = Buffer.from(text(8192));
    const { root, assets } = build({ "compiler-abc123.js": compilerSource });
    // A sentinel that is smaller than the source but is not its brotli: reused only if the bytes
    // match, so the sidecar shows which path ran.
    const sentinel = Buffer.from("reused");

    await precompressClient(root, { source: compilerSource, brotli: sentinel });
    expect(readFileSync(join(assets, "compiler-abc123.js.br"))).toEqual(sentinel);

    // Same length, one byte different: reuse must compare the bytes, not only their length.
    const almost = Buffer.from(compilerSource);
    almost[0] = almost[0] === 0x61 ? 0x62 : 0x61;
    await precompressClient(root, { source: almost, brotli: sentinel });
    const recompressed = readFileSync(join(assets, "compiler-abc123.js.br"));
    expect(recompressed).not.toEqual(sentinel);
    expect(brotliDecompressSync(recompressed)).toEqual(compilerSource);
    expect(recompressed).toEqual(await compressAsset(compilerSource));
  });
});
