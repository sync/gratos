// The compile playground's one option (docs/plan.html "A compile playground", P6): what fields
// are by default. One choice of three, so the combination upstream forbids
// (`strictSemanticNullability` with `nullableByDefault` off) cannot be made:
// - "nullable": Gratos' default, `{}`;
// - "non-null": `nullableByDefault: false`;
// - "semantic": `strictSemanticNullability: true`, which marks a field that is non-null in
//   TypeScript with `@semanticNonNull`.
// The address carries it beside the code (`&fields=non-null`), nothing for the default.

export const FIELDS = ["nullable", "non-null", "semantic"] as const;
export type Fields = (typeof FIELDS)[number];

export const DEFAULT_FIELDS: Fields = "nullable";

/** Each choice's label, in the order the page shows them. */
export const FIELDS_LABELS: Readonly<Record<Fields, string>> = {
  nullable: "Nullable",
  "non-null": "Non-null",
  semantic: "Semantically non-null",
};

/** The `gratos` config for a choice; undefined for the default (the playground's `{}`). */
export const fieldsConfig = (fields: Fields): Readonly<Record<string, boolean>> | undefined => {
  switch (fields) {
    case "nullable":
      return undefined;
    case "non-null":
      return { nullableByDefault: false };
    case "semantic":
      return { strictSemanticNullability: true };
  }
};

/** The choice a value names, or the default for anything else (a missing or unknown value). */
export const parseFields = (value: string | null): Fields =>
  FIELDS.find((fields) => fields === value) ?? DEFAULT_FIELDS;
