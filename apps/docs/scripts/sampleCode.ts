// The code a docs sample's "Try it" link opens in the compile playground (docs/plan.html, "A
// compile playground", P7, and "Try it" for the samples with several files, P8). The page compiles
// one file, so:
// - a sample with one .ts file opens that file, byte for byte;
// - a sample with several opens the files JOINED lists for it, in order (the caption's file
//   first): the ones the schema comes from. The others use the generated schema at runtime, or
//   build another schema, and are not what the compiler reads. With several listed files, each is
//   shown under a line with its name.
// A link's files must not import another file by a relative path: in the page's one file, the
// import would point at nothing. content.ts calls `sampleCode` for each caption and `checkJoined`
// once per build; both throw, naming the sample (and the file), on anything they refuse.

/** A sample's .ts files, directly in its directory (not `generated/`): name to text. */
export type SampleFiles = Readonly<Record<string, string>>;

/** Each sample with several .ts files: the files its link holds, in order, the caption's first. */
export type Joined = Readonly<Record<string, ReadonlyArray<string>>>;

export const JOINED = {
  "permissions-directives": ["getAllUsers.ts", "directives.ts"],
  "scalars-serialization": ["scalars.ts"],
  "schema-merging": ["greeting.ts"],
} as const satisfies Joined;

/**
 * A quoted module specifier starting `./` or `../`: after `from` (an import, or an `export …
 * from`), after `import` (a side-effect import), or in `import(` (a dynamic or type import), with
 * only whitespace between. It reads the text, so such a string in a comment matches too: the
 * build then fails, naming the file, which is accepted.
 */
const RELATIVE_SPECIFIER = /\b(?:from|import)\s*(?:\(\s*)?["']\.\.?\//;

/** The joined text of several files: each under a line with its name, one blank line between. */
const join = (files: ReadonlyArray<{ readonly name: string; readonly text: string }>): string =>
  files.map(({ name, text }) => `// ${name}\n${text.trimEnd()}\n`).join("\n");

/** The code `sample`'s link opens, from its caption's file and its .ts files. */
export const sampleCode = (
  sample: string,
  captionFile: string,
  files: SampleFiles,
  joined: Joined = JOINED,
): string => {
  const names = Object.keys(files).toSorted();
  let chosen: ReadonlyArray<string>;
  if (names.length === 1) {
    chosen = names;
  } else {
    const list = joined[sample];
    if (list === undefined) {
      throw new Error(
        `${sample} has several .ts files (${names.join(", ")}), and no list of the ones its "Try it" opens (scripts/sampleCode.ts, JOINED).`,
      );
    }
    for (const [position, name] of list.entries()) {
      if (!names.includes(name)) {
        throw new Error(`${sample}: JOINED lists ${name}, which the sample does not have.`);
      }
      if (list.indexOf(name) !== position) {
        throw new Error(`${sample}: JOINED lists ${name} twice.`);
      }
    }
    if (list[0] !== captionFile) {
      throw new Error(
        `${sample}: JOINED's first file must be the caption's, ${captionFile}, not ${list[0] ?? "none"}.`,
      );
    }
    chosen = list;
  }
  const texts = chosen.map((name) => ({ name, text: files[name] ?? "" }));
  for (const { name, text } of texts) {
    if (RELATIVE_SPECIFIER.test(text)) {
      throw new Error(
        `${sample}/${name} imports a file by a relative path: in the compile playground's one file, it would point at nothing.`,
      );
    }
  }
  const [only] = texts;
  return texts.length === 1 && only !== undefined ? only.text : join(texts);
};

/**
 * Fails when JOINED and the samples disagree, whether or not a page shows the sample: a sample
 * with several .ts files and no entry, or an entry for a sample without several (one removed, or
 * down to one file). `samples` is every sample directory's name and its number of .ts files.
 */
export const checkJoined = (
  samples: Readonly<Record<string, number>>,
  joined: Joined = JOINED,
): void => {
  for (const [sample, count] of Object.entries(samples)) {
    if (count > 1 && joined[sample] === undefined) {
      throw new Error(
        `${sample} has ${String(count)} .ts files, and no list of the ones its "Try it" opens (scripts/sampleCode.ts, JOINED).`,
      );
    }
  }
  for (const sample of Object.keys(joined)) {
    const count = samples[sample];
    if (count === undefined) {
      throw new Error(`JOINED lists ${sample}, which is not a sample.`);
    }
    if (count < 2) {
      throw new Error(
        `JOINED lists ${sample}, which has ${String(count)} .ts file${count === 1 ? "" : "s"}: only a sample with several needs a list.`,
      );
    }
  }
};
