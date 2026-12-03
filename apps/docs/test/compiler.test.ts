// The compile playground's compiler bundle (docs/plan.html "A compile playground", P1):
// app/compile/compiler.js, the file the page runs in a worker, loaded here as a browser would run
// it. With `process.browser` set, TypeScript 5.9.2 sets up no `ts.sys` (no Node file system), as
// in a browser. Every docs sample (content/samples/<name>/: all its .ts files, its own `gratos`
// config) compiles through it to the files the CLI, on TypeScript 7, generated and committed,
// byte for byte; and a Gratos error comes back as the CLI's message. `pnpm test` builds the
// bundle first (`pnpm run compiler`).
//
// The site's build (P3) emits that bundle as it is, under a hashed name (the page imports it with
// `?url&no-inline`), and nothing else it builds holds TypeScript: no other asset, and not the
// server build. Beside it, the build writes it precompressed with brotli (P4), at most
// COMPILER_BROTLI_BOUND: what a reader downloads on the editor's first focus, most of the cold
// time e2e/compileSpeed.spec.ts bounds.
//
// Every docs sample's caption has "Try it" (P7, P8), whose code compiles through it to the
// sample's committed schema; a link joined from several files is exactly those files, and
// typechecks as one (the compiler skips TypeScript's full typecheck).
import { execFile } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";

import { Predicate, Schema } from "effect";
import { beforeAll, describe, expect, it } from "vitest";

import { fragmentCode } from "../app/compile/address.ts";
import type { compile as Compile } from "../app/compile/compiler.js";
import { fieldsConfig } from "../app/compile/options.ts";
import { MIN_BYTES, PRECOMPRESSED } from "../scripts/precompress.ts";
import { JOINED } from "../scripts/sampleCode.ts";
import { sampleNames } from "../scripts/samples.ts";

const appDir = join(import.meta.dirname, "..");
const samplesDir = join(appDir, "content", "samples");

const Tsconfig = Schema.Struct({ gratos: Schema.Unknown });

let compile: typeof Compile;
beforeAll(async () => {
  // TypeScript reads it once, when the bundle first runs.
  Reflect.set(process, "browser", true);
  ({ compile } = await import("../app/compile/compiler.js"));
});

describe("the compiler bundle", () => {
  it.each(sampleNames())("compiles sample %s to its committed files", (name) => {
    const dir = join(samplesDir, name);
    const { gratos } = Schema.decodeUnknownSync(Tsconfig)(
      JSON.parse(readFileSync(join(dir, "tsconfig.json"), "utf8")),
    );
    const files = Object.fromEntries(
      readdirSync(dir)
        .filter((file) => file.endsWith(".ts"))
        .map((file) => [file, readFileSync(join(dir, file), "utf8")]),
    );
    const result = compile(files, gratos);
    expect(result._tag, result._tag === "Failed" ? result.message : "").toBe("Compiled");
    const generated = result._tag === "Compiled" ? result.files : [];
    expect(generated.map((file) => file.path)).toEqual(
      expect.arrayContaining(["generated/schema.graphql", "generated/schema.ts"]),
    );
    for (const file of generated) {
      expect(file.content, file.path).toBe(readFileSync(join(dir, file.path), "utf8"));
    }
  });

  it("returns a Gratos error as the CLI's message", () => {
    const result = compile({
      "models.ts":
        "/** @gqlType */\nexport class User {\n  /** @gqlField */\n  friend: Friend;\n}\n",
    });
    expect(result._tag).toBe("Failed");
    expect(result._tag === "Failed" ? result.message : "").toContain(
      "models.ts:4:11 - error: Unable to resolve type reference.",
    );
  });
});

/** Every sample caption in the docs' generated content: its sample and its "Try it" link, if any. */
const sampleCaptions = (): Array<{
  readonly sample: string;
  readonly href: string | undefined;
}> => {
  const content = Schema.decodeUnknownSync(
    Schema.Struct({ pages: Schema.Array(Schema.Struct({ html: Schema.String })) }),
  )(
    JSON.parse(
      readFileSync(join(import.meta.dirname, "..", "src", "generated", "content.json"), "utf8"),
    ),
  );
  return content.pages.flatMap(({ html }) =>
    [
      ...html.matchAll(/<figure class="code-sample" data-sample="([^"]+)">(.*?)<\/figcaption>/gs),
    ].map(([, sample = "", caption = ""]) => ({
      sample,
      href: /<a class="code-try" href="([^"]+)"/.exec(caption)?.[1]?.replaceAll("&amp;", "&"),
    })),
  );
};

/** The code a sample's link opens, decoded as the page decodes it. */
const linkCode = (href: string | undefined): string | undefined => {
  const fragment = fragmentCode(new URL(href ?? "", "https://gratos.dev").hash);
  return fragment.kind === "code" ? fragment.source : undefined;
};

const sampleFile = (sample: string, file: string) =>
  readFileSync(join(samplesDir, sample, file), "utf8");

describe("the docs samples' Try it links (P7, P8)", () => {
  const captions = sampleCaptions();
  const codeOf = (sample: string) =>
    linkCode(captions.find((caption) => caption.sample === sample)?.href);

  it("are on every sample's caption", () => {
    expect(captions.length).toBeGreaterThan(80);
    for (const { sample, href } of captions) {
      expect(href, sample).toBeDefined();
    }
  });

  it("open a sample with several files as the files its schema comes from", () => {
    // One listed file: that file, byte for byte, with no name line.
    expect(codeOf("scalars-serialization")).toBe(sampleFile("scalars-serialization", "scalars.ts"));
    expect(codeOf("schema-merging")).toBe(sampleFile("schema-merging", "greeting.ts"));
    // Two: each under its name, the caption's first, and not the runtime file beside them.
    const permissions = "permissions-directives";
    expect(codeOf(permissions)).toBe(
      [
        `// getAllUsers.ts\n${sampleFile(permissions, "getAllUsers.ts").trimEnd()}\n`,
        `// directives.ts\n${sampleFile(permissions, "directives.ts").trimEnd()}\n`,
      ].join("\n"),
    );
    expect(codeOf(permissions)).not.toContain("applyRolePermissions");
  });

  // The compiler reports syntax errors, not type errors: a join that repeats an import still
  // compiles to the same schema. tsc, with the samples' options, as an ES module that resolves the
  // docs app's packages, in a directory outside the repo.
  const joinedSamples = Object.entries(JOINED)
    .filter(([, files]) => files.length > 1)
    .map(([sample]) => sample);

  it("join several files for at least one sample", () => {
    expect(joinedSamples.length).toBeGreaterThan(0);
  });

  it.each(joinedSamples)("open %s's joined code, which typechecks", async (sample) => {
    const code = codeOf(sample);
    expect(code).toBeDefined();
    const dir = mkdtempSync(join(tmpdir(), "docs-joined-"));
    try {
      writeFileSync(join(dir, "models.ts"), code ?? "");
      writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
      writeFileSync(
        join(dir, "tsconfig.json"),
        JSON.stringify({
          extends: join(samplesDir, "tsconfig.base.json"),
          include: ["models.ts"],
        }),
      );
      symlinkSync(join(appDir, "node_modules"), join(dir, "node_modules"));
      const output = await promisify(execFile)(
        join(appDir, "node_modules", ".bin", "tsc"),
        ["--noEmit", "-p", join(dir, "tsconfig.json")],
        { cwd: dir },
      ).then(
        ({ stdout }) => stdout,
        (error: unknown) =>
          Predicate.hasProperty(error, "stdout") && typeof error.stdout === "string"
            ? error.stdout || String(error)
            : String(error),
      );
      expect(output).toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each(captions.filter(({ href }) => href !== undefined))(
    "open $sample's code, which compiles to its committed schema below the header",
    ({ sample, href }) => {
      const fragment = fragmentCode(new URL(href ?? "", "https://gratos.dev").hash);
      expect(fragment.kind, sample).toBe("code");
      if (fragment.kind !== "code") {
        return;
      }
      const result = compile({ "models.ts": fragment.source }, fieldsConfig(fragment.fields));
      expect(result._tag, result._tag === "Failed" ? result.message : "").toBe("Compiled");
      const sdl =
        result._tag === "Compiled"
          ? (result.files.find((file) => file.path === "schema.graphql")?.content ?? "")
          : "";
      const committed = readFileSync(
        join(samplesDir, sample, "generated", "schema.graphql"),
        "utf8",
      );
      // The page prints the default header; the samples set schemaHeader: null.
      expect(sdl.endsWith(committed), sample).toBe(true);
      expect(
        sdl
          .slice(0, sdl.length - committed.length)
          .split("\n")
          .every((line) => line === "" || line.startsWith("#")),
        sample,
      ).toBe(true);
    },
  );
});

/** The precompressed compiler's bound, in bytes: 1 MiB (893,070 bytes on TypeScript 5.9.2). */
const COMPILER_BROTLI_BOUND = 1024 * 1024;

/** TypeScript's own source: a name only its compiler API has. */
const holdsTypeScript = (text: string) => text.includes("createSourceFile");

/** Every script under `dir`, at any depth. */
const scripts = (dir: string): Array<string> =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.m?js$/.test(name))
    .map((name) => join(dir, name));

describe("the site's build", () => {
  const assetsDir = join(appDir, "build", "client", "assets");
  const bundle = readFileSync(join(appDir, "app", "compile", "compiler.js"));

  it("emits the compiler bundle as it is, under a hashed name", () => {
    const emitted = readdirSync(assetsDir).filter((name) => /^compiler-[\w-]+\.js$/.test(name));
    expect(emitted).toHaveLength(1);
    expect(readFileSync(join(assetsDir, emitted[0] ?? "")).equals(bundle)).toBe(true);
    expect(holdsTypeScript(bundle.toString("utf8"))).toBe(true);
  });

  it("precompresses the compiler: a .br of at most 1 MiB that decodes to it byte for byte", () => {
    // scripts/precompress.ts, which the build runs (docs/plan.html "A compile playground", P4).
    const emitted = readdirSync(assetsDir).filter((name) => /^compiler-[\w-]+\.js\.br$/.test(name));
    expect(emitted).toHaveLength(1);
    const brotli = readFileSync(join(assetsDir, emitted[0] ?? ""));
    expect(brotli.length).toBeLessThan(bundle.length);
    expect(brotliDecompressSync(brotli).equals(bundle)).toBe(true);
    // What the first focus downloads.
    expect(brotli.length).toBeLessThanOrEqual(COMPILER_BROTLI_BOUND);
  });

  it("precompresses every script and stylesheet of 1 KiB or more that brotli shrinks", () => {
    // scripts/precompress.ts (docs/plan.html "Faster everywhere", S7).
    const names = readdirSync(assetsDir);
    const eligible = names.filter(
      (name) =>
        PRECOMPRESSED.test(name) &&
        // The compiler's .br is written whatever its size.
        (/^compiler-[\w-]+\.js$/.test(name) ||
          readFileSync(join(assetsDir, name)).length >= MIN_BYTES),
    );
    expect(eligible.some((name) => name.endsWith(".css"))).toBe(true);
    expect(eligible.length).toBeGreaterThan(10);
    for (const name of eligible) {
      const bytes = readFileSync(join(assetsDir, name));
      if (names.includes(`${name}.br`)) {
        // A smaller .br, which decodes to the asset byte for byte.
        const brotli = readFileSync(join(assetsDir, `${name}.br`));
        expect(brotli.length, name).toBeLessThan(bytes.length);
        expect(brotliDecompressSync(brotli).equals(bytes), name).toBe(true);
      } else {
        // Skipped only when brotli does not shrink it.
        const best = brotliCompressSync(bytes, {
          params: { [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY },
        });
        expect(best.length, name).toBeGreaterThanOrEqual(bytes.length);
      }
    }
    // Nothing else has one.
    const sidecars = names.filter((name) => name.endsWith(".br"));
    expect(sidecars.every((name) => eligible.includes(name.slice(0, -3)))).toBe(true);
    expect(sidecars.length).toBeGreaterThan(10);
  });

  it("puts TypeScript in no other asset, and not in the server build", () => {
    // The one asset the test above checks byte for byte.
    const compiler = new Set(
      readdirSync(assetsDir)
        .filter((name) => /^compiler-[\w-]+\.js$/.test(name))
        .map((name) => join(assetsDir, name)),
    );
    const holding = [
      ...scripts(join(appDir, "build", "client")).filter((path) => !compiler.has(path)),
      ...scripts(join(appDir, "build", "server")),
    ].filter((path) => holdsTypeScript(readFileSync(path, "utf8")));
    expect(holding).toEqual([]);
  });
});
