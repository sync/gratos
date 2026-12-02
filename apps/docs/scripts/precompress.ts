// Writes the compile playground's compiler precompressed (docs/plan.html "A compile playground",
// P4): `compiler-<hash>.js.br`, at brotli's best quality, beside the compiler asset of a client
// build. The host sends it to a request that takes br (src/host/precompressed.ts). The docs
// `build` script runs it after React Router's build:
//
//   node scripts/precompress.ts [build/client]
//
// It fails unless the build has exactly one compiler asset, and unless brotli makes it smaller.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { constants, brotliCompressSync } from "node:zlib";

const clientDir = process.argv[2] ?? "build/client";
const assets = join(clientDir, "assets");

const compilers = readdirSync(assets).filter((name) => /^compiler-[\w-]+\.js$/.test(name));
const [name] = compilers;
if (compilers.length !== 1 || name === undefined) {
  throw new Error(
    `Expected one compiler asset in ${assets}, found ${String(compilers.length)}: ${compilers.join(", ")}`,
  );
}

const source = readFileSync(join(assets, name));
const brotli = brotliCompressSync(source, {
  params: {
    [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
    [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
    [constants.BROTLI_PARAM_SIZE_HINT]: source.length,
  },
});
if (brotli.length >= source.length) {
  throw new Error(`Brotli does not make ${name} smaller (${String(brotli.length)} bytes).`);
}
writeFileSync(join(assets, `${name}.br`), brotli);
process.stdout.write(
  `${name}.br: ${String(brotli.length)} bytes (${String(source.length)} uncompressed).\n`,
);
