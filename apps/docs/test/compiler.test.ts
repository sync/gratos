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
// server build. Beside it, the build writes it precompressed with brotli (P4).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";

import { Schema } from "effect";
import { beforeAll, describe, expect, it } from "vitest";

import { fragmentCode } from "../app/compile/address.ts";
import type { compile as Compile } from "../app/compile/compiler.js";
import { fieldsConfig } from "../app/compile/options.ts";
import { sampleNames } from "../scripts/samples.ts";

const samplesDir = join(import.meta.dirname, "..", "content", "samples");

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

/** Whether a sample is one source file (the compile playground compiles one). */
const oneFile = (name: string) =>
  readdirSync(join(samplesDir, name)).filter((file) => file.endsWith(".ts")).length === 1;

describe("the docs samples' Try it links (P7)", () => {
  const captions = sampleCaptions();

  it("are on every one-file sample's caption, and on no other", () => {
    expect(captions.length).toBeGreaterThan(80);
    for (const { sample, href } of captions) {
      expect(href !== undefined, sample).toBe(oneFile(sample));
    }
    expect(captions.filter(({ href }) => href === undefined).length).toBeGreaterThan(0);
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

/** TypeScript's own source: a name only its compiler API has. */
const holdsTypeScript = (text: string) => text.includes("createSourceFile");

/** Every script under `dir`, at any depth. */
const scripts = (dir: string): Array<string> =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.m?js$/.test(name))
    .map((name) => join(dir, name));

describe("the site's build", () => {
  const appDir = join(import.meta.dirname, "..");
  const assetsDir = join(appDir, "build", "client", "assets");
  const bundle = readFileSync(join(appDir, "app", "compile", "compiler.js"));

  it("emits the compiler bundle as it is, under a hashed name", () => {
    const emitted = readdirSync(assetsDir).filter((name) => /^compiler-[\w-]+\.js$/.test(name));
    expect(emitted).toHaveLength(1);
    expect(readFileSync(join(assetsDir, emitted[0] ?? "")).equals(bundle)).toBe(true);
    expect(holdsTypeScript(bundle.toString("utf8"))).toBe(true);
  });

  it("precompresses the compiler: a smaller .br that decodes to it byte for byte", () => {
    // scripts/precompress.ts, which the build runs (docs/plan.html "A compile playground", P4).
    const emitted = readdirSync(assetsDir).filter((name) => name.endsWith(".br"));
    expect(emitted).toEqual([expect.stringMatching(/^compiler-[\w-]+\.js\.br$/)]);
    const brotli = readFileSync(join(assetsDir, emitted[0] ?? ""));
    expect(brotli.length).toBeLessThan(bundle.length);
    expect(brotliDecompressSync(brotli).equals(bundle)).toBe(true);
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
