// Writes a client build's scripts and stylesheets precompressed: `<asset>.br`, at brotli's best
// quality, beside each `.js` and `.css` asset of at least MIN_BYTES (docs/plan.html "A compile
// playground", P4, for the compiler; "Faster everywhere", S7, for the rest). The host sends it to
// a request that takes br (src/host/precompressed.ts), where the pages handler would compress the
// asset on the fly, at Effect's default quality, on every request. The docs `build` script runs it
// after React Router's build:
//
//   node scripts/precompress.ts [build/client]
//
// It fails unless the build has exactly one compiler asset, and unless brotli makes it smaller
// (whatever its size); another asset that is too small, or that brotli does not make smaller, gets
// no `.br`, and loses one an earlier run left. The assets compress in parallel. It reads the
// assets directory's own files: Vite writes them flat.
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants } from "node:zlib";

/** Smaller assets are left to the on-the-fly compression (a few bytes saved, a file more). */
export const MIN_BYTES = 1024;

/** The assets that get a `.br`: scripts and stylesheets. */
export const PRECOMPRESSED = /\.(?:js|css)$/;

if (import.meta.main) {
  const compress = promisify(brotliCompress);

  const clientDir = process.argv[2] ?? "build/client";
  const assets = join(clientDir, "assets");

  const names = readdirSync(assets);
  const compilers = names.filter((name) => /^compiler-[\w-]+\.js$/.test(name));
  const [compiler] = compilers;
  if (compilers.length !== 1 || compiler === undefined) {
    throw new Error(
      `Expected one compiler asset in ${assets}, found ${String(compilers.length)}: ${compilers.join(", ")}`,
    );
  }

  const written = await Promise.all(
    names
      .filter((name) => PRECOMPRESSED.test(name))
      .map(async (name) => {
        const source = readFileSync(join(assets, name));
        const sidecar = join(assets, `${name}.br`);
        if (source.length < MIN_BYTES && name !== compiler) {
          rmSync(sidecar, { force: true });
          return undefined;
        }
        const brotli = await compress(source, {
          params: {
            [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
            [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
            [constants.BROTLI_PARAM_SIZE_HINT]: source.length,
          },
        });
        if (brotli.length >= source.length) {
          if (name === compiler) {
            throw new Error(
              `Brotli does not make ${name} smaller (${String(brotli.length)} bytes).`,
            );
          }
          rmSync(sidecar, { force: true });
          return undefined;
        }
        writeFileSync(sidecar, brotli);
        return { name, bytes: source.length, brotli: brotli.length };
      }),
  );
  for (const file of written) {
    if (file !== undefined) {
      process.stdout.write(
        `${file.name}.br: ${String(file.brotli)} bytes (${String(file.bytes)} uncompressed).\n`,
      );
    }
  }
}
