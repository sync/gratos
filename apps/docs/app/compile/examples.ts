// The compile playground's examples (docs/plan.html "A compile playground", P3): each one is a
// directory of content/compile-examples/, its models.ts and the files the CLI generated for it
// with the playground's own config (`"gratos": {}`, so schema.graphql and schema.ts beside it).
// `pnpm codegen` writes them and packs them into src/generated/compile-examples.json, and
// `codegen:check` checks both (scripts/samples.ts). The page shows an example's committed files
// until the reader's first compile, so they are what the worker would answer, byte for byte (the
// browser tests check it).
import packed from "../../src/generated/compile-examples.json" with { type: "json" };

/** A generated file, named as the worker names it (relative to models.ts). */
export interface GeneratedFile {
  readonly path: string;
  readonly content: string;
}

export interface CompileExample {
  /** Its directory under content/compile-examples/, and its `?example=` in the URL. */
  readonly name: string;
  readonly label: string;
  readonly source: string;
  readonly files: ReadonlyArray<GeneratedFile>;
}

/** The packed example `name`: its source and the CLI's files. */
const packedExample = (name: string) => {
  const found = packed.find((example) => example.name === name);
  if (found === undefined) {
    throw new Error(`content/compile-examples/${name} is not packed: run pnpm codegen`);
  }
  return found;
};

/** In the menu's order: the first is the one the page opens with. */
const LABELS = [
  ["first-type", "A first type"],
  ["effect-resolver", "An Effect resolver"],
  ["subscription", "A subscription"],
  ["interface", "An interface"],
  ["enum", "An enum"],
] as const;

export const COMPILE_EXAMPLES: ReadonlyArray<CompileExample> = LABELS.map(([name, label]) => ({
  name,
  label,
  source: packedExample(name).source,
  files: packedExample(name).files,
}));

const [FIRST] = COMPILE_EXAMPLES;
if (FIRST === undefined) {
  throw new Error("content/compile-examples has no example");
}

/** The example `name` names, or the first. */
export const compileExample = (name: string | null): CompileExample =>
  COMPILE_EXAMPLES.find((example) => example.name === name) ?? FIRST;
