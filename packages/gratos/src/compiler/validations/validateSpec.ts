import type { Diagnostic, DiagnosticRelatedInformation } from "#typescript";

import { isBuiltInScalar, isTypeDefinition, Kind, namedTypeOf } from "../../graphql/ast.ts";
import type {
  ConstDirectiveNode,
  ConstValueNode,
  DirectiveDefinitionNode,
  DocumentNode,
  EnumValueDefinitionNode,
  FieldDefinitionNode,
  FloatValueNode,
  InputObjectTypeDefinitionNode,
  InputValueDefinitionNode,
  InterfaceTypeDefinitionNode,
  IntValueNode,
  Location,
  NamedTypeNode,
  ObjectTypeDefinitionNode,
  TypeDefinitionNode,
  TypeNode,
} from "../../graphql/ast.ts";
import { GraphQLSyntaxError, schemaErrors } from "../../graphql/engine.ts";
import type { SchemaError } from "../../graphql/engine.ts";
import { enumValueNameProblem, nameProblem } from "../../graphql/names.ts";
import { print, printType, printValue } from "../../graphql/print.ts";
import { visit } from "../../graphql/visit.ts";
import { withoutBuiltInScalars } from "../printSchema.ts";
import { gqlErr, gqlRelated, locationlessErr } from "../utils/DiagnosticError.ts";
import type { DiagnosticsWithoutLocationResult } from "../utils/DiagnosticError.ts";
import { err, ok } from "../utils/Result.ts";
import { DefaultMap } from "../utils/helpers.ts";

/**
 * Checks the schema against the GraphQL specification.
 *
 * The server's engine decides: it validates the very SDL that Gratos writes, so a schema that
 * passes here is one the server accepts, if it has a `Query` type. It names a rule and a schema
 * coordinate, which for some rules is only the container of what is wrong. `Explainer` finds the
 * nodes, and words each error as graphql-js does. An error it has no explanation for is reported
 * as the engine words it, at its coordinate, so none is ever lost.
 */
export function validateSpec(doc: DocumentNode): DiagnosticsWithoutLocationResult<DocumentNode> {
  // First, because what is not a name, say, could be read as more than one, or as other syntax.
  const unprintable = unprintableProblems(doc);
  if (unprintable.length > 0) {
    return err(distinct(unprintable).map(diagnosticOf));
  }
  const repeats = repeatedInLiterals(doc);
  let errors: ReadonlyArray<SchemaError>;
  try {
    errors = [...schemaErrors(print(withoutBuiltInScalars(doc))), ...builtInScalarErrors(doc)];
  } catch (error) {
    // The engine has limits of its own, such as how deep a value may be nested.
    if (error instanceof GraphQLSyntaxError) {
      return err([locationlessErr(error.message)]);
    }
    throw error;
  }
  return errors.length === 0 && repeats.length === 0
    ? ok(doc)
    : err(new Explainer(doc, errors).diagnostics(repeats));
}

/** Names and literals that TypeScript can write, and GraphQL cannot. */
const unprintableProblems = (doc: DocumentNode): ReadonlyArray<Problem> => {
  const problems: Array<Problem> = [];
  const check = (node: Located, message: string | undefined): void => {
    if (message !== undefined) {
      problems.push({ message, nodes: [node] });
    }
  };
  const checkNumber = (node: FloatValueNode | IntValueNode): void =>
    check(node, Number.isFinite(Number(node.value)) ? undefined : "This number is too large.");
  visit(doc, {
    [Kind.ENUM_VALUE_DEFINITION]: ({ name }) => check(name, enumValueNameProblem(name.value)),
    [Kind.ENUM]: (node) => check(node, enumValueNameProblem(node.value)),
    [Kind.NAME]: (node) => check(node, nameProblem(node.value)),
    [Kind.INT]: checkNumber,
    [Kind.FLOAT]: checkNumber,
    [Kind.STRING]: (node) =>
      check(
        node,
        node.value.isWellFormed()
          ? undefined
          : "GraphQL cannot represent this text: it contains half of a surrogate pair.",
      ),
  });
  return problems;
};

/**
 * Names given twice in an object literal or in a directive's arguments. The engine looks for them
 * only where it knows which names to expect: not in the value of a custom scalar.
 */
const repeatedInLiterals = (doc: DocumentNode): ReadonlyArray<Problem> => {
  const problems: Array<Problem> = [];
  visit(doc, {
    [Kind.OBJECT]: ({ fields }) => {
      for (const { name, nodes } of byName(fields)) {
        problems.push(...duplicates(nodes, `There can be only one input field named "${name}".`));
      }
    },
    [Kind.DIRECTIVE]: (directive) => {
      for (const nodes of repeated(directive.arguments ?? [])) {
        problems.push({
          message: `There can be only one argument named "${nodes[0].name.value}".`,
          nodes: nodes.map(({ name }) => name),
        });
      }
    },
  });
  return problems.map((problem) => ({ ...problem, isStructural: true }));
};

/**
 * What is wrong with the app's definitions of built-in scalars. Gratos leaves them out of the SDL,
 * so they are only checked for their names and directives.
 */
const builtInScalarErrors = (doc: DocumentNode): ReadonlyArray<SchemaError> => {
  const scalars = doc.definitions.filter(
    (node) => node.kind === Kind.SCALAR_TYPE_DEFINITION && isBuiltInScalar(node.name.value),
  );
  return repeated(scalars).length === 0 &&
    scalars.every(({ directives = [] }) => !directives.length)
    ? []
    : schemaErrors(print(doc)).filter(
        ({ code, coordinate = "" }) =>
          isBuiltInScalar(coordinate) &&
          code !== "typeNameNotBuiltin" &&
          code !== "specifiedByNotBuiltin",
      );
};

/** While one of these is broken, what the others find can mislead, so it is not reported. */
const STRUCTURAL_RULES = new Set([
  "typeNameNotBuiltin",
  "typeNamesUnique",
  "directiveNamesUnique",
  "fieldNamesUnique",
  "inputFieldNamesUnique",
  "enumValuesUnique",
  "argNamesUnique",
  "directivesDefined",
  "directiveLocationsValid",
  "directiveNotRepeated",
]);

type Located = { readonly loc?: Location | undefined };

/** An error and its nodes: the first is where it is, the others are related. */
type Problem = {
  readonly message: string;
  readonly nodes: ReadonlyArray<Located | undefined>;
  readonly related?: ReadonlyArray<DiagnosticRelatedInformation>;
  /** As a rule of `STRUCTURAL_RULES`, in an error of another rule. */
  readonly isStructural?: boolean;
};

/** A problem of a literal value, `path` being where in it. */
type ValueProblem = Problem & { readonly path: ReadonlyArray<string | number> };

type Composite = ObjectTypeDefinitionNode | InterfaceTypeDefinitionNode;
type Member = FieldDefinitionNode | InputValueDefinitionNode | EnumValueDefinitionNode;

/** What a schema coordinate names. */
type Site = {
  readonly coordinate: string;
  readonly type?: TypeDefinitionNode;
  readonly directive?: DirectiveDefinitionNode;
  readonly member?: Member;
  readonly argument?: InputValueDefinitionNode;
};

const DIRECTIVE_LOCATIONS = {
  [Kind.SCALAR_TYPE_DEFINITION]: "SCALAR",
  [Kind.OBJECT_TYPE_DEFINITION]: "OBJECT",
  [Kind.FIELD_DEFINITION]: "FIELD_DEFINITION",
  [Kind.INTERFACE_TYPE_DEFINITION]: "INTERFACE",
  [Kind.UNION_TYPE_DEFINITION]: "UNION",
  [Kind.ENUM_TYPE_DEFINITION]: "ENUM",
  [Kind.ENUM_VALUE_DEFINITION]: "ENUM_VALUE",
  [Kind.INPUT_OBJECT_TYPE_DEFINITION]: "INPUT_OBJECT",
  [Kind.INPUT_VALUE_DEFINITION]: "INPUT_FIELD_DEFINITION",
  [Kind.DIRECTIVE_DEFINITION]: "DIRECTIVE_DEFINITION",
} as const;

const named = <T extends { readonly name: { readonly value: string } }>(
  nodes: ReadonlyArray<T> | undefined,
  name: string,
): Array<T> => (nodes ?? []).filter((node) => node.name.value === name);

const membersOf = (type: TypeDefinitionNode): ReadonlyArray<Member> => {
  switch (type.kind) {
    case Kind.OBJECT_TYPE_DEFINITION:
    case Kind.INTERFACE_TYPE_DEFINITION:
    case Kind.INPUT_OBJECT_TYPE_DEFINITION:
      return type.fields ?? [];
    case Kind.ENUM_TYPE_DEFINITION:
      return type.values ?? [];
    default:
      return [];
  }
};

const nodeOf = ({ argument, member, type, directive }: Site) =>
  argument ?? member ?? type ?? directive;

const argumentsOf = ({
  directive,
  member,
}: Site): ReadonlyArray<InputValueDefinitionNode> | undefined =>
  directive?.arguments ?? (member?.kind === Kind.FIELD_DEFINITION ? member.arguments : undefined);

const isRequired = (node: InputValueDefinitionNode): boolean =>
  node.type.kind === Kind.NON_NULL_TYPE && node.defaultValue === undefined;

const deprecatedDirective = (node: {
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
}): ConstDirectiveNode | undefined => named(node.directives, "deprecated")[0];

const isOneOf = (type: InputObjectTypeDefinitionNode): boolean =>
  named(type.directives, "oneOf").length > 0;

const printPath = (path: ReadonlyArray<string | number>): string =>
  path.length === 0
    ? ""
    : ` at ${path.map((key) => (typeof key === "number" ? `[${key}]` : `.${key}`)).join("")}`;

class Explainer {
  private readonly errors: ReadonlyArray<SchemaError>;
  /** By name, every definition: a name may be defined twice. */
  private readonly types = new DefaultMap<string, Array<TypeDefinitionNode>>(() => []);
  private readonly directives = new DefaultMap<string, Array<DirectiveDefinitionNode>>(() => []);

  constructor(doc: DocumentNode, errors: ReadonlyArray<SchemaError>) {
    const order = new Map<string, number>();
    for (const [index, node] of doc.definitions.entries()) {
      const coordinate = `${node.kind === Kind.DIRECTIVE_DEFINITION ? "@" : ""}${node.name.value}`;
      order.set(coordinate, index);
      if (node.kind === Kind.DIRECTIVE_DEFINITION) {
        this.directives.get(node.name.value).push(node);
      } else if (isTypeDefinition(node)) {
        this.types.get(node.name.value).push(node);
      }
    }
    // The engine reports rule by rule. A reader wants what is wrong with a type together.
    const orderOf = ({ coordinate }: SchemaError): number =>
      order.get(/^@?\w*/.exec(coordinate ?? "")?.[0] ?? "") ?? -1;
    this.errors = errors.toSorted((a, b) => orderOf(a) - orderOf(b));
  }

  /** The diagnostics of the errors, and of the problems the engine does not look for. */
  diagnostics(others: ReadonlyArray<Problem>): Array<Diagnostic> {
    const explained = this.errors.flatMap((error) => {
      const isStructural = STRUCTURAL_RULES.has(error.code);
      return this.explain(error).map((problem) =>
        isStructural ? { ...problem, isStructural } : problem,
      );
    });
    // An explanation may cover several errors: all that one coordinate has of a rule, say.
    const all = distinct([...explained, ...others]);
    const structural = all.filter(({ isStructural }) => isStructural);
    return (structural.length > 0 ? structural : all).map(diagnosticOf);
  }

  private explain(error: SchemaError): ReadonlyArray<Problem> {
    const sites = this.sitesOf(error.coordinate ?? "");
    const explanations = sites.map((site) => this.problemsAt(site, error));
    const problems = explanations.flatMap((explanation) => explanation ?? []);
    // A cycle is reported at one of its types only.
    if (
      problems.length > 0 ||
      (error.code === "inputObjectUnbreakableCycle" && !explanations.includes(undefined))
    ) {
      return problems;
    }
    return [{ message: error.message, nodes: [sites[0] && nodeOf(sites[0])] }];
  }

  /** What `coordinate` names: more than one node when a name is defined twice. */
  private sitesOf(coordinate: string): ReadonlyArray<Site> {
    const [, at, owner = "", member, argument] =
      /^(@?)(\w+)(?:\.(\w+))?(?:\((\w+):\))?$/.exec(coordinate) ?? [];
    let sites: Array<Site> =
      at === "@"
        ? this.directives.get(owner).map((directive) => ({ coordinate, directive }))
        : this.types.get(owner).map((type) => ({ coordinate, type }));
    if (member !== undefined) {
      sites = sites.flatMap((site) =>
        named(site.type && membersOf(site.type), member).map((node) => ({ ...site, member: node })),
      );
    }
    if (argument !== undefined) {
      sites = sites.flatMap((site) =>
        named(argumentsOf(site), argument).map((node) => ({ ...site, argument: node })),
      );
    }
    return sites;
  }

  /** `undefined` for a rule whose coordinate and message say all there is. */
  private problemsAt(site: Site, error: SchemaError): ReadonlyArray<Problem> | undefined {
    const { coordinate, type, member, argument } = site;
    const input = argument ?? (member?.kind === Kind.INPUT_VALUE_DEFINITION ? member : undefined);
    switch (error.code) {
      case "typeNamesUnique":
        return duplicates(
          this.types.get(coordinate),
          `There can be only one type named "${coordinate}".`,
        );
      case "directiveNamesUnique":
        return duplicates(
          this.directives.get(coordinate.slice(1)),
          `There can be only one directive named "${coordinate}".`,
        );
      case "fieldNamesUnique":
      case "inputFieldNamesUnique":
      case "enumValuesUnique": {
        const what = error.code === "enumValuesUnique" ? "Enum value" : "Field";
        const [owner, name = ""] = coordinate.split(".");
        return this.types
          .get(owner)
          .flatMap((node) =>
            duplicates(
              named(membersOf(node), name),
              `${what} "${coordinate}" can only be defined once.`,
            ),
          );
      }
      case "argNamesUnique": {
        const nodes = named(argumentsOf(site), argument?.name.value ?? "").map(({ name }) => name);
        const message = `Argument "${coordinate}" can only be defined once.`;
        return nodes.length > 1 ? [{ message, nodes }] : [];
      }

      case "directivesDefined":
      case "directiveLocationsValid":
      case "directiveNotRepeated":
      case "appliedDirectiveArguments":
        return this.directiveProblems(site, error);

      case "typeNameNotBuiltin":
        return type?.kind === Kind.SCALAR_TYPE_DEFINITION
          ? []
          : [
              {
                message: `Type "${coordinate}" cannot be defined, because GraphQL already has a type of that name.`,
                nodes: [type],
              },
            ];
      case "rootTypesAreObjects":
        return [
          {
            message: `${coordinate} root type must be Object type${coordinate === "Query" ? "" : " if provided"}, it cannot be ${coordinate}.`,
            nodes: [type],
          },
        ];
      case "directiveUsesItself":
      case "directiveReferencesItselfIndirectly":
        return [
          {
            message: `Directive "${coordinate}" cannot be applied within its own definition, or within the types of its arguments.`,
            nodes: [site.directive],
          },
        ];
      case "typeNameReserved":
      case "directiveNameReserved":
      case "fieldNameReserved":
      case "argNameReserved":
      case "enumValueNameReserved":
      case "inputFieldNameReserved": {
        const node = nodeOf(site);
        return (
          node && [
            {
              message: `Name "${node.name.value}" must not begin with "__", which is reserved by GraphQL introspection.`,
              nodes: [node],
            },
          ]
        );
      }

      case "fieldOutputType":
        return member?.kind === Kind.FIELD_DEFINITION
          ? [
              {
                message: `The type of ${coordinate} must be Output Type but got: ${printType(member.type)}.`,
                nodes: [member.type],
              },
            ]
          : undefined;
      case "argInputType":
      case "inputFieldInputType":
        return (
          input && [
            {
              message: `The type of ${coordinate} must be Input Type but got: ${printType(input.type)}.`,
              nodes: [input.type],
            },
          ]
        );
      case "requiredArgNotDeprecated":
      case "requiredInputFieldNotDeprecated":
        return (
          input && [
            {
              message: `Required ${argument ? "argument" : "input field"} ${coordinate} cannot be deprecated.`,
              nodes: [deprecatedDirective(input), input.type],
            },
          ]
        );
      case "argDefaultCompatible":
      case "inputFieldDefaultCompatible":
        return (
          input?.defaultValue &&
          this.valueProblems(input.type, input.defaultValue).map((problem) => ({
            ...problem,
            message: `${coordinate} has invalid default value${printPath(problem.path)}: ${problem.message}`,
          }))
        );
      case "oneOfFieldNullable":
        return (
          input && [
            { message: `OneOf input field ${coordinate} must be nullable.`, nodes: [input.type] },
          ]
        );
      case "oneOfFieldNoDefault":
        return (
          input && [
            {
              message: `OneOf input field ${coordinate} cannot have a default value.`,
              nodes: [input],
            },
          ]
        );
      case "inputObjectDefaultValueCycle":
        return (
          input && [
            {
              message: `Invalid circular reference. The default value of Input Object field ${coordinate} expands without end.`,
              nodes: [input.defaultValue],
            },
          ]
        );
      case "inputObjectUnbreakableCycle":
        return this.inputCycle(coordinate);

      case "unionMembersDefined":
        return [
          {
            message: `Union type ${coordinate} must define one or more member types.`,
            nodes: [type],
          },
        ];
      case "enumValuesDefined":
        return [
          { message: `Enum type ${coordinate} must define one or more values.`, nodes: [type] },
        ];
      case "inputFieldsDefined":
        return [
          {
            message: `Input Object type ${coordinate} must define one or more fields.`,
            nodes: [type],
          },
        ];
      case "unionMembersObjects":
        return type?.kind === Kind.UNION_TYPE_DEFINITION
          ? this.notOfKind(type.types, Kind.OBJECT_TYPE_DEFINITION).map(({ name, nodes }) => ({
              message: `Union type ${coordinate} can only include Object types, it cannot include ${name}.`,
              nodes,
            }))
          : undefined;
      case "unionMembersUnique":
        return type?.kind === Kind.UNION_TYPE_DEFINITION
          ? repeated(type.types ?? []).map((nodes) => ({
              message: `Union type ${coordinate} can only include type ${nodes[0].name.value} once.`,
              nodes,
            }))
          : undefined;

      case "implementsUnique":
        return isComposite(type)
          ? repeated(type.interfaces ?? []).map((nodes) => ({
              message: `Type ${coordinate} can only implement ${nodes[0].name.value} once.`,
              nodes,
            }))
          : undefined;
      case "implementsInterfaces":
        return isComposite(type)
          ? this.notOfKind(type.interfaces, Kind.INTERFACE_TYPE_DEFINITION).map(
              ({ name, nodes }) => ({
                message: `Type ${coordinate} must only implement Interface types, it cannot implement ${name}.`,
                nodes,
              }),
            )
          : undefined;
      case "implementsItself":
        return isComposite(type)
          ? [
              {
                message: `Type ${coordinate} cannot implement itself because it would create a circular reference.`,
                nodes: named(type.interfaces, coordinate),
              },
            ]
          : undefined;
      case "implTransitive":
        return isComposite(type) ? this.missingAncestors(type) : undefined;
      case "implFieldProvided":
      case "implFieldCovariant":
      case "implArgProvided":
      case "implArgInvariant":
      case "implExtraArgOptional":
      case "implDeprecation":
        return isComposite(type)
          ? this.interfacesOf(type).flatMap((parent) =>
              (parent.fields ?? []).flatMap((expected) =>
                this.implementationProblems(error.code, site, type, parent, expected),
              ),
            )
          : undefined;
      default:
        return undefined;
    }
  }

  private typeOf(name: string): TypeDefinitionNode | undefined {
    return this.types.get(name)[0];
  }

  /** Each name among `references` whose type is of another kind. */
  private notOfKind(
    references: ReadonlyArray<NamedTypeNode> | undefined,
    kind: TypeDefinitionNode["kind"],
  ): Array<{ readonly name: string; readonly nodes: Array<NamedTypeNode> }> {
    return byName(references ?? []).filter(({ name }) => this.typeOf(name)?.kind !== kind);
  }

  private interfacesOf(type: Composite): Array<InterfaceTypeDefinitionNode> {
    const names = new Set((type.interfaces ?? []).map(({ name }) => name.value));
    return [...names].flatMap((name) => {
      const parent = this.typeOf(name);
      return parent?.kind === Kind.INTERFACE_TYPE_DEFINITION && parent !== type ? [parent] : [];
    });
  }

  private missingAncestors(type: Composite): Array<Problem> {
    const own = type.name.value;
    return this.interfacesOf(type).flatMap((parent) =>
      (parent.interfaces ?? [])
        .filter(({ name }) => named(type.interfaces, name.value).length === 0)
        .map((node) => ({
          message:
            node.name.value === own
              ? `Type ${own} cannot implement ${parent.name.value} because it would create a circular reference.`
              : `Type ${own} must implement ${node.name.value} because it is implemented by ${parent.name.value}.`,
          nodes: [node, ...named(type.interfaces, parent.name.value)],
        })),
    );
  }

  private implementationProblems(
    code: string,
    { member, argument }: Site,
    type: Composite,
    parent: InterfaceTypeDefinitionNode,
    expected: FieldDefinitionNode,
  ): Array<Problem> {
    const own = type.name.value;
    const name = expected.name.value;
    const theirs = `${parent.name.value}.${name}`;
    if (code === "implFieldProvided") {
      return named(type.fields, name).length > 0
        ? []
        : [
            {
              message: `Interface field ${theirs} expected but ${own} does not provide it.`,
              nodes: [expected, type],
            },
          ];
    }
    if (member?.kind !== Kind.FIELD_DEFINITION || member.name.value !== name) {
      return [];
    }
    const ours = `${own}.${name}`;
    const argumentName = argument?.name.value ?? "";
    const expectedArgument = named(expected.arguments, argumentName)[0];
    switch (code) {
      case "implFieldCovariant":
        return this.isSubtype(member.type, expected.type)
          ? []
          : [
              {
                message: `Interface field ${theirs} expects type ${printType(expected.type)} but ${ours} is type ${printType(member.type)}.`,
                nodes: [expected.type, member.type],
              },
            ];
      case "implArgProvided":
        return (expected.arguments ?? [])
          .filter((arg) => named(member.arguments, arg.name.value).length === 0)
          .map((arg) => ({
            message: `Interface field argument ${theirs}(${arg.name.value}:) expected but ${ours} does not provide it.`,
            nodes: [arg, member],
          }));
      case "implArgInvariant":
        return argument === undefined ||
          expectedArgument === undefined ||
          printType(argument.type) === printType(expectedArgument.type)
          ? []
          : [
              {
                message: `Interface field argument ${theirs}(${argumentName}:) expects type ${printType(expectedArgument.type)} but ${ours}(${argumentName}:) is type ${printType(argument.type)}.`,
                nodes: [expectedArgument.type, argument.type],
              },
            ];
      case "implExtraArgOptional":
        return argument === undefined || expectedArgument !== undefined
          ? []
          : [
              {
                message: `Argument "${ours}(${argumentName}:)" must not be required type "${printType(argument.type)}" if not provided by the Interface field "${theirs}".`,
                nodes: [argument, expected],
              },
            ];
      default:
        return deprecatedDirective(expected) !== undefined
          ? []
          : [
              {
                message: `Interface field ${theirs} is not deprecated, so implementation field ${ours} must not be deprecated.`,
                nodes: [deprecatedDirective(member), member.type],
              },
            ];
    }
  }

  private isSubtype(type: TypeNode, expected: TypeNode): boolean {
    if (expected.kind === Kind.NON_NULL_TYPE) {
      return type.kind === Kind.NON_NULL_TYPE && this.isSubtype(type.type, expected.type);
    }
    if (type.kind === Kind.NON_NULL_TYPE) {
      return this.isSubtype(type.type, expected);
    }
    if (type.kind === Kind.LIST_TYPE) {
      return expected.kind === Kind.LIST_TYPE && this.isSubtype(type.type, expected.type);
    }
    if (expected.kind === Kind.LIST_TYPE) {
      return false;
    }
    if (type.name.value === expected.name.value) {
      return true;
    }
    const child = this.typeOf(type.name.value);
    const parent = this.typeOf(expected.name.value);
    return parent?.kind === Kind.UNION_TYPE_DEFINITION
      ? named(parent.types, type.name.value).length > 0
      : isComposite(child) && named(child.interfaces, expected.name.value).length > 0;
  }

  /** The cycle of required fields that an input object leads to, reported once for its members. */
  private inputCycle(start: string): Array<Problem> | undefined {
    const cyclic = this.errors
      .filter(({ code }) => code === "inputObjectUnbreakableCycle")
      .map(({ coordinate }) => coordinate ?? "");
    const path: Array<{ readonly owner: string; readonly field: InputValueDefinitionNode }> = [];
    let owner = start;
    while (!path.some((step) => step.owner === owner)) {
      const type = this.typeOf(owner);
      if (type?.kind !== Kind.INPUT_OBJECT_TYPE_DEFINITION) {
        return undefined;
      }
      const field = type.fields?.find(
        (node) =>
          (isOneOf(type) || node.type.kind === Kind.NON_NULL_TYPE) &&
          cyclic.includes(namedTypeOf(node.type).name.value) &&
          !printType(node.type).includes("["),
      );
      if (field === undefined) {
        // It leads to a OneOf type without fields, which has no value either and is reported.
        return this.errors.some(({ code }) => code === "inputFieldsDefined") ? [] : undefined;
      }
      path.push({ owner, field });
      owner = namedTypeOf(field.type).name.value;
    }
    const cycle = path.slice(path.findIndex((step) => step.owner === owner));
    const reportedWith = cyclic.find((name) => cycle.some((step) => step.owner === name));
    if (owner !== start || reportedWith !== start) {
      return [];
    }
    const fields = cycle.map((step) => `${step.owner}.${step.field.name.value}`).join(", ");
    return [
      {
        message: `Input Object ${owner} cannot be provided a finite value because it references itself through fields: ${fields}.`,
        nodes: cycle.map(({ field }) => field),
      },
    ];
  }

  // ---- Applied directives ----

  private directiveProblems(site: Site, error: SchemaError): Array<Problem> {
    const node = nodeOf(site);
    if (node === undefined) {
      return [];
    }
    // The message is the only place the engine names the directive.
    const name = /@(\w+)/.exec(error.message)?.[1] ?? "";
    const uses = named(node.directives, name);
    switch (error.code) {
      case "directivesDefined":
        return uses.map((use) => ({ message: `Unknown directive "@${name}".`, nodes: [use] }));
      case "directiveLocationsValid": {
        const location =
          site.argument === undefined ? DIRECTIVE_LOCATIONS[node.kind] : "ARGUMENT_DEFINITION";
        return uses.map((use) => ({
          message: `Directive "@${name}" may not be used on ${location}.`,
          nodes: [use],
        }));
      }
      case "directiveNotRepeated":
        return uses.slice(1).map((use) => ({
          message: `The directive "@${name}" can only be used once at this location.`,
          nodes: [uses[0], use],
        }));
      default:
        return uses.flatMap((use) => this.argumentProblems(use));
    }
  }

  private argumentProblems(use: ConstDirectiveNode): Array<Problem> {
    const name = use.name.value;
    const [directive] = this.directives.get(name);
    const definitions =
      (directive === undefined ? BUILT_IN_ARGUMENTS.get(name) : directive.arguments) ?? [];
    const given = use.arguments ?? [];
    const problems: Array<Problem> = [];
    for (const definition of definitions) {
      const argument = definition.name.value;
      if (isRequired(definition) && named(given, argument).length === 0) {
        problems.push({
          message: `Argument "@${name}(${argument}:)" of type "${printType(definition.type)}" is required, but it was not provided.`,
          nodes: [use],
          isStructural: true,
        });
      }
    }
    for (const argument of given) {
      const definition = named(definitions, argument.name.value)[0];
      if (definition === undefined) {
        problems.push({
          message: `Unknown argument "${argument.name.value}" on directive "@${name}".`,
          nodes: [argument],
          isStructural: true,
        });
        continue;
      }
      const type = this.typeOf(namedTypeOf(definition.type).name.value);
      const related =
        type === undefined || type.kind === Kind.SCALAR_TYPE_DEFINITION
          ? []
          : [gqlRelated(type, "Input type defined here")];
      for (const problem of this.valueProblems(definition.type, argument.value)) {
        problems.push({ ...problem, related });
      }
    }
    return problems;
  }

  // ---- Values ----

  private valueProblems(
    type: TypeNode,
    value: ConstValueNode,
    path: ReadonlyArray<string | number> = [],
  ): Array<ValueProblem> {
    const problem = (message: string, node: Located = value) => [{ message, nodes: [node], path }];
    if (type.kind === Kind.NON_NULL_TYPE) {
      return value.kind === Kind.NULL
        ? problem(`Expected value of non-null type "${printType(type)}" not to be null.`)
        : this.valueProblems(type.type, value, path);
    }
    if (value.kind === Kind.NULL) {
      return [];
    }
    if (type.kind === Kind.LIST_TYPE) {
      // A single value stands for a list of one.
      return value.kind === Kind.LIST
        ? value.values.flatMap((item, index) =>
            this.valueProblems(type.type, item, [...path, index]),
          )
        : this.valueProblems(type.type, value, path);
    }

    const name = type.name.value;
    const found = printValue(value);
    if (isBuiltInScalar(name)) {
      const message = scalarProblem(name, value);
      return message === undefined ? [] : problem(message);
    }
    const definition = this.typeOf(name);
    if (definition?.kind === Kind.ENUM_TYPE_DEFINITION) {
      if (value.kind !== Kind.ENUM) {
        return problem(`Enum "${name}" cannot represent non-enum value: ${found}.`);
      }
      return named(definition.values, value.value).length === 0
        ? problem(`Value "${value.value}" does not exist in "${name}" enum.`)
        : [];
    }
    if (definition?.kind !== Kind.INPUT_OBJECT_TYPE_DEFINITION) {
      return [];
    }
    if (value.kind !== Kind.OBJECT) {
      return problem(`Expected value of type "${name}" to be an object, found: ${found}.`);
    }
    const problems: Array<ValueProblem> = [];
    for (const field of definition.fields ?? []) {
      const fieldName = field.name.value;
      const given = named(value.fields, fieldName).at(-1);
      if (given !== undefined) {
        problems.push(...this.valueProblems(field.type, given.value, [...path, fieldName]));
      } else if (isRequired(field)) {
        problems.push(
          ...problem(
            `Expected value of type "${name}" to include required field "${fieldName}", found: ${found}.`,
          ),
        );
      }
    }
    const unknown = value.fields.filter(
      (field) => named(definition.fields, field.name.value).length === 0,
    );
    for (const field of unknown) {
      problems.push(
        ...problem(
          `Expected value of type "${name}" not to include unknown field "${field.name.value}", found: ${found}.`,
          field,
        ),
      );
    }
    const [only, ...others] = value.fields.filter((field) => !unknown.includes(field));
    if (
      isOneOf(definition) &&
      (only === undefined || others.length > 0 || only.value.kind === Kind.NULL)
    ) {
      problems.push({
        message: `Within OneOf Input Object type "${name}", exactly one field must be specified, and the value for that field must be non-null.`,
        nodes: [value],
        path: only !== undefined && others.length === 0 ? [...path, only.name.value] : path,
      });
    }
    return problems;
  }
}

const isComposite = (node: TypeDefinitionNode | undefined): node is Composite =>
  node?.kind === Kind.OBJECT_TYPE_DEFINITION || node?.kind === Kind.INTERFACE_TYPE_DEFINITION;

const diagnosticOf = ({ message, nodes, related = [] }: Problem): Diagnostic => {
  const [first, ...rest] = nodes.filter((node): node is Located => node?.loc !== undefined);
  if (first === undefined) {
    return locationlessErr(message);
  }
  // What is written in one docblock tag is all at the tag.
  const elsewhere = rest.filter(
    ({ loc }) => loc?.start !== first.loc?.start || loc?.source.name !== first.loc?.source.name,
  );
  const all = [...elsewhere.map((node) => gqlRelated(node, "Related location")), ...related];
  return gqlErr(first, message, all.length === 0 ? undefined : all);
};

const distinct = (problems: ReadonlyArray<Problem>): ReadonlyArray<Problem> => {
  const byKey = new Map<string, Problem>();
  for (const problem of problems) {
    const places = problem.nodes.map((node) => [node?.loc?.source.name, node?.loc?.start]);
    const key = JSON.stringify([problem.message, places]);
    if (!byKey.has(key)) {
      byKey.set(key, problem);
    }
  }
  return [...byKey.values()];
};

/** An error at each node after the first. */
const duplicates = (
  nodes: ReadonlyArray<{ readonly name: Located }>,
  message: string,
): Array<Problem> => nodes.slice(1).map((node) => ({ message, nodes: [nodes[0].name, node.name] }));

const byName = <T extends { readonly name: { readonly value: string } }>(
  nodes: ReadonlyArray<T>,
): Array<{ readonly name: string; readonly nodes: Array<T> }> =>
  [...new Set(nodes.map(({ name }) => name.value))].map((name) => ({
    name,
    nodes: named(nodes, name),
  }));

/** The nodes of each name that more than one has. */
const repeated = <T extends { readonly name: { readonly value: string } }>(
  nodes: ReadonlyArray<T>,
): Array<Array<T>> =>
  byName(nodes)
    .map((group) => group.nodes)
    .filter(({ length }) => length > 1);

const builtInArgument = (
  name: string,
  typeName: string,
  isNonNull: boolean,
): InputValueDefinitionNode => {
  const type: NamedTypeNode = {
    kind: Kind.NAMED_TYPE,
    name: { kind: Kind.NAME, value: typeName, tsIdentifier: -1 },
  };
  return {
    kind: Kind.INPUT_VALUE_DEFINITION,
    name: { kind: Kind.NAME, value: name, tsIdentifier: -1 },
    type: isNonNull ? { kind: Kind.NON_NULL_TYPE, type } : type,
  };
};

const BUILT_IN_ARGUMENTS: ReadonlyMap<string, ReadonlyArray<InputValueDefinitionNode>> = new Map([
  ["deprecated", [builtInArgument("reason", "String", false)]],
  ["specifiedBy", [builtInArgument("url", "String", true)]],
  ["skip", [builtInArgument("if", "Boolean", true)]],
  ["include", [builtInArgument("if", "Boolean", true)]],
]);

const MAX_INT = 2_147_483_647;

/** Why a built-in scalar does not accept a literal. */
const scalarProblem = (name: string, value: ConstValueNode): string | undefined => {
  const found = printValue(value);
  switch (name) {
    case "Int": {
      if (value.kind !== Kind.INT) {
        return `Int cannot represent non-integer value: ${found}`;
      }
      const number = Number(value.value);
      return number > MAX_INT || number < -MAX_INT - 1
        ? `Int cannot represent non 32-bit signed integer value: ${found}`
        : undefined;
    }
    case "Float":
      return value.kind === Kind.INT || value.kind === Kind.FLOAT
        ? undefined
        : `Float cannot represent non numeric value: ${found}`;
    case "String":
      return value.kind === Kind.STRING
        ? undefined
        : `String cannot represent a non string value: ${found}`;
    case "Boolean":
      return value.kind === Kind.BOOLEAN
        ? undefined
        : `Boolean cannot represent a non boolean value: ${found}`;
    default:
      return value.kind === Kind.STRING || value.kind === Kind.INT
        ? undefined
        : `ID cannot represent a non-string and non-integer value: ${found}`;
  }
};
