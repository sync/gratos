// No asset, font or colour from the reference sites (docs/plan.html, "Design": the two sites set
// the layout and the quality bar; Gratos gets its own logo, palette and type). The test reads every
// file the production build serves (build/client, from `pnpm build`) and the app's own sources,
// and fails on:
//
// - a brand colour of either site, written as hex or rgb() (the denylist below);
// - one of their font families, or a font file named after one;
// - a file name carrying one of their asset hashes, or a file whose bytes are one of their assets.
//
// The denylist was read from the sites on 2026-12-01: reactrouter.com's stylesheets
// (/assets/tailwind-Cgtbbhqy.css, /assets/docs-CQG5IWVz.css) and grats.capt.dev's
// (/assets/css/styles.b34a275f.css, Docusaurus), and the files their pages load. The digests are
// the sha256 of those files.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

import { appDir } from "./support/serve.ts";

/** Brand colours, as #rrggbb, and where each comes from. */
const COLOURS: ReadonlyMap<string, string> = new Map([
  // reactrouter.com (its Tailwind theme: the -brand colours, its near-black, its syntax theme).
  ["#f44250", "reactrouter.com red-brand (its focus colour)"],
  ["#3992ff", "reactrouter.com blue-brand"],
  ["#fecc1b", "reactrouter.com yellow-brand"],
  ["#6bd968", "reactrouter.com green-brand"],
  ["#d83bd2", "reactrouter.com pink-brand"],
  ["#121212", "reactrouter.com gray-900"],
  ["#1458e1", "reactrouter.com code theme, blue"],
  ["#ac1fa3", "reactrouter.com code theme, purple"],
  ["#bd1825", "reactrouter.com code theme, red"],
  ["#8ecdff", "reactrouter.com dark code theme, blue"],
  ["#1747b6", "reactrouter.com link blue"],
  // grats.capt.dev (Docusaurus' --ifm-color-primary family, with Grats' own primaries).
  ["#3178c6", "grats.capt.dev primary (TypeScript blue)"],
  ["#e10098", "grats.capt.dev primary (GraphQL pink)"],
  ["#3578e5", "grats.capt.dev Docusaurus primary"],
  ["#2b6ca1", "grats.capt.dev primary-dark"],
  ["#3d86d3", "grats.capt.dev primary-light"],
  ["#102445", "grats.capt.dev primary contrast"],
  ["#ebf2fc", "grats.capt.dev primary contrast"],
]);

/** Their font families, lower-cased. */
const FONTS = ["inter", "source code pro", "fira code", "roboto", "codicon"];

/** Their asset hashes, as they appear in their file names. */
const HASHES = [
  "Cgtbbhqy",
  "CQG5IWVz",
  "CAsaBdPs",
  "DI88m4Yf",
  "b34a275f",
  "f6283f7ccaed1249d9ebbcc5a55d5970",
];

/** The sha256 of their logos, icons, favicons and font files. */
const DIGESTS: ReadonlyMap<string, string> = new Map([
  [
    "7239be38dffa4f12e04534ab3d0bfd7222042bfaf5de4e2b1f77182e196b3804",
    "grats.capt.dev /img/logo.svg",
  ],
  [
    "ea28c8c5080ee15932e0f8720fc25adbd72d7c0f3df07d8ace424230c9b8f18e",
    "grats.capt.dev /img/favicon.ico",
  ],
  [
    "7f261f423093ac8b4bab8b49e1beb9f03d48cf91cb133cf46aa2edf6a52d53af",
    "reactrouter.com icons sprite",
  ],
  [
    "46327a9e48a1b93b44f4c4821e507af3c56933b561046a3fdf91932abfd9708b",
    "reactrouter.com favicon-light.png",
  ],
  [
    "e91a9390b8934e57f9b77e023f6adcd027dad547295d31804047ae1c0cef9d59",
    "reactrouter.com favicon-dark.png",
  ],
  [
    "1b58736bc7273e9ea9d2af00b79ad72774a0bb5386345f158f845fd154926ccf",
    "reactrouter.com Inter roman",
  ],
  [
    "65279caff813e60f0d18cf89cc8700f33e6a620cb571e98330bd5775c8c9801c",
    "reactrouter.com Inter italic",
  ],
  [
    "b3cd5207c55c2931d5da413dc84ff30377f1eb0631eec11812b2e578aa6b685b",
    "reactrouter.com Source Code Pro",
  ],
  [
    "66ebfb611bd9b74761a78434645ae8ac1c4b610aaf063f18e6d6d7f66e7b613b",
    "reactrouter.com Source Code Pro italic",
  ],
]);

const filesUnder = (dir: string): Array<string> =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });

const clientDir = new URL("build/client/", appDir).pathname;
const built = filesUnder(clientDir);
/** The app's own sources that hold colours or markup: the stylesheet, components, the favicon. */
const sources = [
  ...filesUnder(new URL("app/", appDir).pathname),
  ...filesUnder(new URL("public/", appDir).pathname),
];
const TEXT = /\.(?:css|js|svg|html|md|tsx?|json)$/;

const hex = (value: number) => value.toString(16).padStart(2, "0");

/** Every colour written in `text`, as #rrggbb. */
const coloursIn = (text: string): Set<string> => {
  const found = new Set<string>();
  for (const [match] of text.matchAll(/#[0-9a-f]{3,8}\b/gi)) {
    const digits = match.slice(1).toLowerCase();
    if (digits.length === 3 || digits.length === 4) {
      const [r, g, b] = [digits.charAt(0), digits.charAt(1), digits.charAt(2)];
      found.add(`#${r}${r}${g}${g}${b}${b}`);
    } else if (digits.length === 6 || digits.length === 8) {
      found.add(`#${digits.slice(0, 6)}`);
    }
  }
  for (const match of text.matchAll(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/gi)) {
    found.add(`#${hex(Number(match[1]))}${hex(Number(match[2]))}${hex(Number(match[3]))}`);
  }
  return found;
};

describe("no asset, font or colour from the reference sites", () => {
  it("finds the build", () => {
    expect(built.some((file) => file.endsWith(".css"))).toBe(true);
    expect(built.some((file) => file.endsWith(".woff2"))).toBe(true);
  });

  it("uses none of their brand colours", () => {
    const hits = [...built, ...sources].flatMap((file) =>
      TEXT.test(file)
        ? [...coloursIn(readFileSync(file, "utf8"))].flatMap((colour) => {
            const where = COLOURS.get(colour);
            return where === undefined
              ? []
              : [`${relative(appDir.pathname, file)}: ${colour} (${where})`];
          })
        : [],
    );
    expect(hits).toEqual([]);
  });

  it("loads none of their fonts", () => {
    const families = built
      .filter((file) => file.endsWith(".css"))
      .flatMap((file) =>
        [...readFileSync(file, "utf8").matchAll(/font-family:\s*([^;}]+)/g)].flatMap((match) =>
          (match[1] ?? "")
            .split(",")
            .map((family) => family.trim().replaceAll(/["']/g, "").toLowerCase()),
        ),
      );
    expect(families.filter((family) => FONTS.includes(family))).toEqual([]);
    const fontFiles = built.filter((file) => /\.(?:woff2?|ttf|otf)$/.test(file));
    expect(fontFiles.length).toBeGreaterThan(0);
    expect(
      fontFiles.filter((file) => {
        const name = file.toLowerCase().replaceAll(/[-_]/g, " ");
        return FONTS.some((font) => name.includes(font));
      }),
    ).toEqual([]);
  });

  it("serves none of their files", () => {
    expect(built.filter((file) => HASHES.some((hash) => file.includes(hash)))).toEqual([]);
    const copies = [...built, ...sources].flatMap((file) => {
      const digest = createHash("sha256").update(readFileSync(file)).digest("hex");
      const what = DIGESTS.get(digest);
      return what === undefined ? [] : [`${relative(appDir.pathname, file)} is ${what}`];
    });
    expect(copies).toEqual([]);
  });
});
