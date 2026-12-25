// Random SDL from a few names, so that references resolve, collide and contradict each other: most
// schemas break a rule or two. The same seed always gives the same schema.

/** mulberry32: small, fast, and good enough to choose with. */
const randomOf = (seed: number): (() => number) => {
  let state = seed;
  return () => {
    state = (state + 0x6d_2b_79_f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
};

const OBJECTS = ["Cat", "Dog"];
const INTERFACES = ["Node", "Pet", "Being"];
const INPUTS = ["Filter", "Range", "Choice"];
const ENUMS = ["Color", "Size"];
const UNIONS = ["Any"];
const SCALARS = ["Date"];
const BUILT_IN = ["Int", "Float", "String", "Boolean", "ID"];
const FIELDS = ["id", "name", "size"];
const DIRECTIVES = ["tag", "cost"];
const LOCATIONS = [
  "OBJECT",
  "INTERFACE",
  "FIELD_DEFINITION",
  "ARGUMENT_DEFINITION",
  "INPUT_FIELD_DEFINITION",
  "INPUT_OBJECT",
  "ENUM",
  "ENUM_VALUE",
  "UNION",
  "SCALAR",
];

const DESCRIPTIONS = [
  '"Short."',
  '""',
  String.raw`"Ends with a quote \" and \\ and é 🎉 \u0007"`,
  '"""\n  Two lines,\n    the second indented.\n"""',
  String.raw`"""Ends with a backslash \\ """`,
  String.raw`"""Has \""" inside, and ends with "quotes" """`,
  '"""  leading space"""',
  `"${"long ".repeat(20)}"`,
];

const parenthesized = (items: ReadonlyArray<string>): string =>
  items.length === 0 ? "" : `(${items.join(", ")})`;

const braces = (items: ReadonlyArray<string>): string =>
  items.length === 0 ? "" : ` {\n${items.map((item) => `  ${item}`).join("\n")}\n}`;

export const generateSchema = (seed: number): string => {
  const random = randomOf(seed);
  // Most schemas are mostly right, or every one would stop at its first error.
  const mistakes = [0, 0.004, 0.015, 0.06][seed % 4];
  const chance = (probability: number): boolean => random() < probability;
  const wrong = (): boolean => chance(mistakes);
  const pick = <T>(items: ReadonlyArray<T>): T => items[Math.floor(random() * items.length)];
  const some = <T>(items: ReadonlyArray<T>, probability = 0.6): Array<T> =>
    items.filter(() => chance(probability));
  const atLeastOne = <T>(items: ReadonlyArray<T>): Array<T> => {
    const chosen = some(items);
    return chosen.length > 0 || wrong() ? chosen : [pick(items)];
  };
  /** `items`, with one of them twice now and then. */
  const list = <T>(items: ReadonlyArray<T>): Array<T> =>
    items.length > 0 && wrong() ? [...items, pick(items)] : [...items];

  const wrap = (name: string): string => {
    const shape = random();
    return shape < 0.45
      ? name
      : shape < 0.7
        ? `${name}!`
        : shape < 0.8
          ? `[${name}]`
          : shape < 0.9
            ? `[${name}!]!`
            : `[[${name}]!]`;
  };
  const outputs = [...BUILT_IN, ...OBJECTS, ...INTERFACES, ...ENUMS, ...UNIONS, ...SCALARS];
  const inputs = [...BUILT_IN, ...INPUTS, ...INPUTS, ...ENUMS, ...SCALARS];

  const value = (depth = 0): string => {
    switch (Math.floor(random() * (depth > 1 ? 7 : 10))) {
      case 0:
        return pick(["1", "0", "-7", "2147483648", "-2147483649", "123456789012345678901"]);
      case 1:
        return pick(["1.5", "-0.25", "1e3"]);
      case 2:
        return pick(['"text"', '""', '"RED"', String.raw`"é \"quoted\" \\ \n"`, '"""block"""']);
      case 3:
        return pick(["true", "false"]);
      case 4:
        return "null";
      case 5:
      case 6:
        return pick(["RED", "GREEN", "LARGE", "OTHER"]);
      case 7:
        return `[${Array.from({ length: Math.floor(random() * 3) }, () => value(depth + 1)).join(", ")}]`;
      default:
        return `{${list(some(FIELDS))
          .map((name) => `${name}: ${value(depth + 1)}`)
          .join(", ")}}`;
    }
  };
  /** A value the type accepts, but for mistakes. */
  const valueFor = (type: string): string => {
    if (wrong() || wrong()) {
      return value();
    }
    const name = type.replaceAll(/[[\]!]/g, "");
    const item =
      {
        Int: "3",
        Float: "2.5",
        String: '"text"',
        Boolean: "true",
        ID: '"a"',
        Color: "RED",
        Size: "LARGE",
      }[name] ?? "{}";
    return type.startsWith("[") ? `[${item}]` : item;
  };

  const signatures = new Map(
    DIRECTIVES.map((name) => [
      name,
      some(["by", "of"]).map((arg) => [
        arg,
        wrap(pick(inputs.filter((type) => type !== "Choice"))),
      ]),
    ]),
  );
  const description = (): string => (chance(0.1) ? `${pick(DESCRIPTIONS)}\n` : "");
  const directives = (canDeprecate = false): string => {
    let applied = "";
    if (canDeprecate ? chance(0.15) : wrong()) {
      applied += ` @deprecated${chance(0.5) ? "" : `(reason: ${wrong() ? value() : '"why"'})`}`;
    }
    for (const name of list(some(DIRECTIVES, 0.12))) {
      const args = list(signatures.get(name) ?? [])
        .filter(([, type]) => (type.endsWith("!") ? !wrong() : chance(0.7)))
        .map(([arg, type]) => `${wrong() ? "other" : arg}: ${valueFor(type)}`);
      applied += ` @${wrong() ? "unknown" : name}${args.length === 0 ? "" : `(${args.join(", ")})`}`;
    }
    return applied;
  };
  const inputValue = (name: string, type: string): string => {
    const initial = chance(0.3) && !/Choice|Cat|Dog/.test(type) ? ` = ${valueFor(type)}` : "";
    const isOptional = !type.endsWith("!") || initial !== "";
    return `${description()}${wrong() ? "__" : ""}${name}: ${type}${initial}${directives(isOptional)}`;
  };
  const argument = (name: string): string =>
    inputValue(name, wrap(wrong() ? pick(OBJECTS) : pick(inputs)));
  // A field that is not required, so `{}` is a value of its type.
  const inputField = (name: string): string => {
    const type = wrap(wrong() ? pick(OBJECTS) : pick(inputs)).replace(/!$/, "");
    return inputValue(name, wrong() || wrong() || wrong() ? `${type}!` : type);
  };
  const choice = (name: string): string =>
    wrong() ? inputField(name) : `${name}: ${wrap(pick(inputs)).replace(/!$/, "")}`;
  const args = (probability: number): string => {
    return parenthesized((chance(probability) ? list(atLeastOne(FIELDS)) : []).map(argument));
  };
  // Interfaces and what implements them mostly agree on a field.
  const shared = new Map(
    FIELDS.map((name) => [name, `${args(0.3)}: ${wrap(pick(outputs))}`] as const),
  );
  const fields = (): string =>
    braces(
      // graphql-js and Gratos both need a composite type to have fields.
      list(wrong() ? [pick(FIELDS), "own"] : FIELDS).map((name) => {
        const signature =
          shared.get(name) !== undefined && !wrong()
            ? shared.get(name)
            : `${args(0.3)}: ${wrap(wrong() ? pick(INPUTS) : pick(outputs))}`;
        return `${description()}${wrong() ? "__" : ""}${name}${signature}${directives()}`;
      }),
    );
  const implemented = (chosen: ReadonlyArray<string>): string => {
    const names = wrong() ? [pick([...OBJECTS, ...INPUTS, ...INTERFACES])] : list(chosen);
    return names.length === 0 ? "" : ` implements ${names.join(" & ")}`;
  };

  const definitions = [
    ...DIRECTIVES.map(
      (name) =>
        `directive @${name}${parenthesized(
          list(signatures.get(name) ?? []).map(([arg, type]) => `${arg}: ${type}`),
        )}${chance(0.6) ? " repeatable" : ""} on ${LOCATIONS.filter(() => !wrong()).join(" | ")}`,
    ),
    ...SCALARS.map((name) => `scalar ${name}${directives()}`),
    ...ENUMS.map(
      (name) =>
        `enum ${name}${directives()}${braces(
          list<string>(
            name === "Color" ? ["RED", "GREEN"] : ["LARGE", wrong() ? "__SMALL" : "SMALL"],
          ).map((item) => `${description()}${item}${directives(true)}`),
        )}`,
    ),
    ...UNIONS.map((name) => {
      const members = list(atLeastOne(wrong() ? [...OBJECTS, pick(outputs)] : OBJECTS));
      return `union ${name}${directives()}${members.length > 0 ? ` = ${members.join(" | ")}` : ""}`;
    }),
    ...INTERFACES.map((name) => `interface ${name}${implemented([])}${directives()}${fields()}`),
    ...INPUTS.map(
      (name) =>
        `input ${name}${name === "Choice" ? " @oneOf" : ""}${directives()}${braces(
          list(atLeastOne(FIELDS)).map(name === "Choice" ? choice : inputField),
        )}`,
    ),
    ...OBJECTS.map(
      (name) => `type ${name}${implemented(some(INTERFACES, 0.4))}${directives()}${fields()}`,
    ),
    `type Query${fields()}`,
  ];
  return definitions.map((definition) => `${description()}${definition}`).join("\n\n");
};
