// The playground's rules, without its server: QueriesOnlyRule and MaxAliasLengthRule, which the
// server validates every document with, playgroundProblems, what the server would refuse, and
// playgroundLinkProblems, which the content pipeline (scripts/content.ts) runs on a GraphQL block
// before it links the block to the playground, so no link opens a query the playground refuses.
import { createServer, incremental, selectionDepth } from "gratos-server";
import type { ReadySchema } from "gratos-server";
import { Kind, parse } from "gratos-server/graphql";
import type {
  Document,
  Fragment,
  Operation,
  SelectionSet,
  ValidationRule,
} from "gratos-server/graphql";

import { operationCost } from "./cost.ts";
import { PLAYGROUND_LIMITS } from "./limits.ts";

/** Refuses every operation but a query (a subscription; a mutation, which the schema lacks). */
export const QueriesOnlyRule: ValidationRule = (context) => ({
  enter: (node) => {
    if (node.kind === Kind.Operation && node.operation !== "query") {
      context.report(`The playground runs queries only, not a ${node.operation}.`, undefined, {
        code: "QUERIES_ONLY",
      });
    }
    return undefined;
  },
});

/**
 * Refuses an alias longer than PLAYGROUND_LIMITS.maxAliasLength characters (ALIAS_TOO_LONG): the
 * answer repeats each key once per list item, and the cost estimate counts a field 1 whatever its
 * key, so a key must stay short for that 1 to cover it. The message says the length, not the alias.
 */
export const MaxAliasLengthRule: ValidationRule = (context) => ({
  enter: (node) => {
    const length = node.kind === Kind.Field ? (node.alias?.length ?? 0) : 0;
    if (length > PLAYGROUND_LIMITS.maxAliasLength) {
      context.report(
        `An alias is ${String(length)} characters long; the limit is ${String(PLAYGROUND_LIMITS.maxAliasLength)}.`,
        undefined,
        { code: "ALIAS_TOO_LONG" },
      );
    }
    return undefined;
  },
});

/**
 * How many @defer and @stream `operation` uses, one in a fragment counted each time the fragment
 * is spread. The document is assumed valid: validation refuses a fragment cycle.
 */
export const deferredCount = (document: Document, operation: Operation): number => {
  const fragments = new Map<string, Fragment>();
  for (const definition of document.definitions) {
    if (definition.kind === Kind.Fragment) {
      fragments.set(definition.name, definition);
    }
  }
  // Counted once per fragment, so one spread many times is walked once.
  const counted = new Map<string, number>();
  const count = (set: SelectionSet): number => {
    let total = 0;
    for (const selection of set.selections) {
      for (const { name } of selection.directives) {
        total += name === "defer" || name === "stream" ? 1 : 0;
      }
      if (selection.kind !== Kind.FragmentSpread) {
        total += selection.selectionSet === null ? 0 : count(selection.selectionSet);
        continue;
      }
      const fragment = fragments.get(selection.name);
      let inside = counted.get(selection.name);
      if (inside === undefined) {
        inside = fragment === undefined ? 0 : count(fragment.selectionSet);
        counted.set(selection.name, inside);
      }
      total += inside;
    }
    return total;
  };
  return count(operation.selectionSet);
};

/** The playground's own validation rules, beside GraphQL's own ones. */
export const PLAYGROUND_RULES: ReadonlyArray<ValidationRule> = [
  QueriesOnlyRule,
  MaxAliasLengthRule,
];

/**
 * The schema of `typeDefs` as a playground's server has it, @defer and @stream included, and that
 * server's check of a document: its syntax, maxTokens, GraphQL's rules and PLAYGROUND_RULES.
 */
export const playgroundSchema = (typeDefs: string): ReadySchema => {
  let checked: ReadySchema | undefined;
  createServer({
    schema: { typeDefs, fields: {} },
    maxTokens: PLAYGROUND_LIMITS.maxTokens,
    plugins: [
      incremental(),
      {
        validationRules: PLAYGROUND_RULES,
        onReady: (ready) => {
          checked = ready;
          return undefined;
        },
      },
    ],
  });
  if (checked === undefined) {
    throw new Error("The server is not ready.");
  }
  return checked;
};

/**
 * Why the playground would refuse `text` before running it, or nothing: an error of the server's
 * check (playgroundSchema), a depth over maxDepth, more @defer and @stream than maxDeferred, or an
 * estimated cost over maxCost (with no variables: each takes its default). The content pipeline
 * links a block to the playground only when this is empty.
 */
export const playgroundProblems = (
  { schema, validate }: ReadySchema,
  text: string,
): ReadonlyArray<string> => {
  const errors = validate(text);
  if (errors.length > 0) {
    return errors.map((error) => error.message);
  }
  const document = parse(text);
  const problems: Array<string> = [];
  for (const definition of document.definitions) {
    if (definition.kind !== Kind.Operation) {
      continue;
    }
    const depth = selectionDepth(document, definition.selectionSet);
    if (depth > PLAYGROUND_LIMITS.maxDepth) {
      problems.push(
        `nested ${String(depth)} levels deep; the limit is ${String(PLAYGROUND_LIMITS.maxDepth)}`,
      );
    }
    const deferred = deferredCount(document, definition);
    if (deferred > PLAYGROUND_LIMITS.maxDeferred) {
      problems.push(
        `uses @defer and @stream ${String(deferred)} times; the limit is ${String(PLAYGROUND_LIMITS.maxDeferred)}`,
      );
    }
    const cost = operationCost(schema, document, definition);
    if (cost > PLAYGROUND_LIMITS.maxCost) {
      problems.push(
        `costs ${cost.toLocaleString("en")}; the limit is ${PLAYGROUND_LIMITS.maxCost.toLocaleString("en")}`,
      );
    }
  }
  return problems;
};

const encoder = new TextEncoder();

/**
 * Why a link to the playground must not open `text`, or nothing: it does not parse, it holds other than exactly one operation (a link's Run sends no operationName, so the
 * server would refuse several), a variable of it is non-null with no default (a link's Run sends
 * no variables, so GraphQL would refuse it), the JSON body Run sends for it (`{ "query": text }`)
 * is over maxBodyBytes, or playgroundProblems.
 */
export const playgroundLinkProblems = (
  schema: ReadySchema,
  text: string,
): ReadonlyArray<string> => {
  let definitions;
  try {
    ({ definitions } = parse(text, PLAYGROUND_LIMITS.maxTokens));
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
  const operations = definitions.filter((definition) => definition.kind === Kind.Operation);
  const [operation] = operations;
  if (operations.length !== 1 || operation === undefined) {
    return [
      `it has ${String(operations.length)} operations; a link runs its only one, and sends no operationName`,
    ];
  }
  const required = operation.variables.filter(
    (variable) => variable.type.kind === Kind.NonNullType && variable.defaultValue === null,
  );
  if (required.length > 0) {
    return required.map(
      (variable) =>
        `its variable $${variable.name} is required and has no default; a link sends no variables`,
    );
  }
  const bytes = encoder.encode(JSON.stringify({ query: text })).byteLength;
  if (bytes > PLAYGROUND_LIMITS.maxBodyBytes) {
    return [
      `its request body is ${String(bytes)} bytes; the limit is ${String(PLAYGROUND_LIMITS.maxBodyBytes)}`,
    ];
  }
  return playgroundProblems(schema, text);
};
