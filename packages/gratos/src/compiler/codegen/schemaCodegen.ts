import { isBuiltInScalar, isTypeDefinition, Kind } from "../../graphql/ast.ts";
import type {
  ConstDirectiveNode,
  ConstValueNode,
  DocumentNode,
  FieldDefinitionNode,
  InputValueDefinitionNode,
  InterfaceTypeDefinitionNode,
  UnionTypeDefinitionNode,
} from "../../graphql/ast.ts";
import { possibleTypes } from "../possibleTypes.ts";
import * as ts from "#typescript";
import { nullThrows } from "../utils/helpers.ts";
import type { GratsConfig } from "../config/config.ts";
import { naturalCompare } from "../utils/naturalCompare.ts";
import TSAstBuilder, { type JsonValue } from "./TSAstBuilder.ts";
import ResolverCodegen from "./resolverCodegen.ts";
import { type Metadata } from "../metadata.ts";
import { SEMANTIC_NON_NULL_DIRECTIVE } from "../publicDirectives.ts";

// `directives` leaves these out: `typeDefs` carries them, and the engine applies them itself.
const ENGINE_DIRECTIVES = new Set([
  "skip",
  "include",
  "deprecated",
  "specifiedBy",
  "oneOf",
  SEMANTIC_NON_NULL_DIRECTIVE,
]);

const GQL_SCALAR_TYPE_NAME = "GqlScalar";
const SCHEMA_TYPE_NAME = "GratosSchema";

const F = ts.factory;

/**
 * The TypeScript module that exports `getSchema()`: the schema as plain data (`GratosSchema`,
 * src/compiler/Types.ts), with the SDL as text and a resolver for each field that needs one. It
 * imports only the app's code, and types.
 */
export function codegen(
  doc: DocumentNode,
  typeDefs: string,
  resolvers: Metadata,
  config: GratsConfig,
  destination: string,
): string {
  const codegen = new Codegen(doc, typeDefs, resolvers, config, destination);

  codegen.schemaDeclarationExport();

  return codegen.print();
}

class Codegen {
  ts: TSAstBuilder;
  resolvers: ResolverCodegen;
  _typeNameMappings: Map<string, string> = new Map();

  private _doc: DocumentNode;
  private _typeDefs: string;
  private _libraryImport: string;
  constructor(
    _doc: DocumentNode,
    _typeDefs: string,
    _resolvers: Metadata,
    config: GratsConfig,
    destination: string,
  ) {
    this._doc = _doc;
    this._typeDefs = _typeDefs;
    this._libraryImport = config.libraryImport;
    this.ts = new TSAstBuilder(destination, config.importModuleSpecifierEnding);
    this.resolvers = new ResolverCodegen(this.ts, _resolvers);
  }

  schemaDeclarationExport(): void {
    this.ts.import(this._libraryImport, [
      { name: SCHEMA_TYPE_NAME, isTypeOnly: true },
    ]);
    const scalars = this.types()
      .filter((type) => type.kind === Kind.SCALAR_TYPE_DEFINITION)
      .map((type) => {
        const name = type.name.value;
        this.ts.import(this._libraryImport, [
          { name: GQL_SCALAR_TYPE_NAME, isTypeOnly: true },
        ]);
        const exported = nullThrows(type.exported);

        const localName = `${name}Internal`;

        this.ts.importUserConstruct(
          exported.tsModulePath,
          exported.exportName,
          localName,
          true,
        );

        return F.createPropertySignature(
          undefined,
          name,
          undefined,
          F.createTypeReferenceNode(GQL_SCALAR_TYPE_NAME, [
            F.createTypeReferenceNode(localName),
          ]),
        );
      });

    const params: ts.ParameterDeclaration[] = [];

    if (scalars.length > 0) {
      const scalarConfig = F.createPropertySignature(
        undefined,
        "scalars",
        undefined,
        F.createTypeLiteralNode(scalars),
      );
      this.ts.addStatement(
        F.createTypeAliasDeclaration(
          [F.createModifier(ts.SyntaxKind.ExportKeyword)],
          "SchemaConfig",
          undefined,
          F.createTypeLiteralNode([scalarConfig]),
        ),
      );
      params.push(
        F.createParameterDeclaration(
          undefined,
          undefined,
          "config",
          undefined,
          F.createTypeReferenceNode("SchemaConfig"),
          undefined,
        ),
      );
    }
    this.ts.functionDeclaration(
      "getSchema",
      [F.createModifier(ts.SyntaxKind.ExportKeyword)],
      params,
      F.createTypeReferenceNode(SCHEMA_TYPE_NAME),
      F.createBlock([F.createReturnStatement(this.schemaLiteral())], true),
    );
  }

  schemaLiteral(): ts.ObjectLiteralExpression {
    return this.ts.objectLiteral([
      F.createPropertyAssignment(
        "typeDefs",
        F.createNoSubstitutionTemplateLiteral(this._typeDefs),
      ),
      F.createPropertyAssignment("fields", this.fields()),
      this.resolveTypes(),
      this.scalars(),
      this.directives(),
    ]);
  }

  // The app's types, in the schema's order.
  types() {
    return this._doc.definitions
      .filter(isTypeDefinition)
      .filter((type) => !isBuiltInScalar(type.name.value));
  }

  // Each custom scalar by name: `config.scalars` may hold others, or give one by a getter.
  scalars(): ts.PropertyAssignment | null {
    const config = F.createPropertyAccessExpression(
      F.createIdentifier("config"),
      F.createIdentifier("scalars"),
    );
    const entries = this.types()
      .filter((type) => type.kind === Kind.SCALAR_TYPE_DEFINITION)
      .map(({ name }) =>
        F.createPropertyAssignment(
          name.value,
          F.createPropertyAccessExpression(config, F.createIdentifier(name.value)),
        ),
      );
    return entries.length === 0
      ? null
      : F.createPropertyAssignment("scalars", this.ts.objectLiteral(entries));
  }

  // One entry for each field with a resolver, keyed by its coordinate. A plain property has none.
  fields(): ts.ObjectLiteralExpression {
    const entries: ts.PropertyAssignment[] = [];
    for (const type of this.types()) {
      if (type.kind !== Kind.OBJECT_TYPE_DEFINITION) {
        continue;
      }
      for (const field of type.fields ?? []) {
        const methods = this.fieldMethods(type.name.value, field);
        if (methods.length > 0) {
          entries.push(
            this.keyed(
              `${type.name.value}.${field.name.value}`,
              this.ts.objectLiteral(methods),
            ),
          );
        }
      }
    }
    return this.ts.objectLiteral(entries);
  }

  fieldMethods(
    typeName: string,
    field: FieldDefinitionNode,
  ): ts.MethodDeclaration[] {
    const fieldName = field.name.value;
    // Note: We assume the default name is used here. When custom operation types are supported
    // we'll need to update this.
    if (typeName === "Subscription") {
      const subscribe = this.resolvers.resolveMethod(fieldName, "subscribe", typeName);
      // Each event is the field's value.
      const resolve = this.ts.method(
        "resolve",
        [this.ts.param("payload")],
        [F.createReturnStatement(F.createIdentifier("payload"))],
      );
      return subscribe === null ? [resolve] : [subscribe, resolve];
    }
    const resolve = this.resolvers.resolveMethod(fieldName, "resolve", typeName, field);
    return resolve === null ? [] : [resolve];
  }

  // The abstract types whose values need their class to tell their type.
  resolveTypes(): ts.PropertyAssignment | null {
    const entries = this.types()
      .filter(
        (type) =>
          type.kind === Kind.INTERFACE_TYPE_DEFINITION ||
          type.kind === Kind.UNION_TYPE_DEFINITION,
      )
      .filter((type) => this.needsResolveType(type))
      .map((type) =>
        F.createPropertyAssignment(type.name.value, F.createIdentifier("resolveType")),
      );
    return entries.length === 0
      ? null
      : F.createPropertyAssignment("resolveType", this.ts.objectLiteral(entries));
  }

  needsResolveType(type: InterfaceTypeDefinitionNode | UnionTypeDefinitionNode): boolean {
    let needsResolveType = false;
    for (const possible of possibleTypes(this._doc, type)) {
      if (possible.hasTypeNameField) {
        continue;
      }

      const name = possible.name.value;
      const exportedMetadata = possible.exported;
      if (exportedMetadata != null) {
        if (!this._typeNameMappings.has(name)) {
          const localName = `${name}Class`;
          this.ts.importUserConstruct(
            exportedMetadata.tsModulePath,
            exportedMetadata.exportName,
            localName,
            false,
          );

          this._typeNameMappings.set(name, localName);
        }
        needsResolveType = true;
      }
    }
    return needsResolveType;
  }

  // The directive annotations of every element that has some, keyed by its coordinate
  // (https://spec.graphql.org/draft/#sec-Schema-Coordinates).
  directives(): ts.PropertyAssignment | null {
    const entries: ts.PropertyAssignment[] = [];
    const add = (
      coordinate: string,
      nodes: readonly ConstDirectiveNode[] | undefined,
    ): void => {
      const annotations = (nodes ?? [])
        .filter((node) => !ENGINE_DIRECTIVES.has(node.name.value))
        .map(annotationOf);
      if (annotations.length > 0) {
        entries.push(this.keyed(coordinate, this.ts.json(annotations)));
      }
    };
    const addArgs = (
      args: ReadonlyArray<InputValueDefinitionNode> | undefined,
      coordinate: string,
    ): void => {
      for (const arg of args ?? []) {
        add(`${coordinate}(${arg.name.value}:)`, arg.directives);
      }
    };
    for (const definition of this._doc.definitions) {
      const name = definition.name.value;
      if (definition.kind === Kind.DIRECTIVE_DEFINITION && !ENGINE_DIRECTIVES.has(name)) {
        addArgs(definition.arguments, `@${name}`);
      }
    }
    for (const type of this.types()) {
      const name = type.name.value;
      add(name, type.directives);
      switch (type.kind) {
        case Kind.OBJECT_TYPE_DEFINITION:
        case Kind.INTERFACE_TYPE_DEFINITION:
          for (const field of type.fields ?? []) {
            const coordinate = `${name}.${field.name.value}`;
            add(coordinate, field.directives);
            addArgs(field.arguments, coordinate);
          }
          break;
        case Kind.INPUT_OBJECT_TYPE_DEFINITION:
          for (const field of type.fields ?? []) {
            add(`${name}.${field.name.value}`, field.directives);
          }
          break;
        case Kind.ENUM_TYPE_DEFINITION:
          for (const value of type.values ?? []) {
            add(`${name}.${value.name.value}`, value.directives);
          }
          break;
      }
    }
    return entries.length === 0
      ? null
      : F.createPropertyAssignment("directives", this.ts.objectLiteral(entries));
  }

  // A property whose name is a coordinate, quoted unless it is an identifier (a type's name).
  keyed(coordinate: string, value: ts.Expression): ts.PropertyAssignment {
    return F.createPropertyAssignment(
      /^\w+$/.test(coordinate) ? coordinate : F.createStringLiteral(coordinate),
      value,
    );
  }

  resolveTypeFunctionDeclaration(): ts.FunctionDeclaration {
    return F.createFunctionDeclaration(
      undefined,
      undefined,
      "resolveType",
      undefined,
      [
        F.createParameterDeclaration(
          undefined,
          undefined,
          "obj",
          undefined,
          F.createTypeReferenceNode("any"),
        ),
      ],
      F.createKeywordTypeNode(ts.SyntaxKind.StringKeyword),
      F.createBlock(
        [
          F.createIfStatement(
            F.createBinaryExpression(
              F.createTypeOfExpression(
                F.createPropertyAccessExpression(
                  F.createIdentifier("obj"),
                  F.createIdentifier("__typename"),
                ),
              ),
              ts.SyntaxKind.EqualsEqualsEqualsToken,
              F.createStringLiteral("string"),
            ),
            F.createBlock(
              [
                F.createReturnStatement(
                  F.createPropertyAccessExpression(
                    F.createIdentifier("obj"),
                    F.createIdentifier("__typename"),
                  ),
                ),
              ],
              true,
            ),
          ),
          F.createVariableStatement(
            undefined,
            F.createVariableDeclarationList(
              [
                F.createVariableDeclaration(
                  F.createIdentifier("prototype"),
                  undefined,
                  undefined,
                  F.createCallExpression(
                    F.createPropertyAccessExpression(
                      F.createIdentifier("Object"),
                      F.createIdentifier("getPrototypeOf"),
                    ),
                    undefined,
                    [F.createIdentifier("obj")],
                  ),
                ),
              ],
              ts.NodeFlags.Let,
            ),
          ),
          F.createWhileStatement(
            F.createIdentifier("prototype"),
            F.createBlock(
              [
                F.createVariableStatement(
                  undefined,
                  F.createVariableDeclarationList(
                    [
                      F.createVariableDeclaration(
                        F.createIdentifier("name"),
                        undefined,
                        undefined,
                        F.createCallExpression(
                          F.createPropertyAccessExpression(
                            F.createIdentifier("typeNameMap"),
                            F.createIdentifier("get"),
                          ),
                          undefined,
                          [
                            F.createPropertyAccessExpression(
                              F.createIdentifier("prototype"),
                              F.createIdentifier("constructor"),
                            ),
                          ],
                        ),
                      ),
                    ],
                    ts.NodeFlags.Const,
                  ),
                ),
                F.createIfStatement(
                  F.createBinaryExpression(
                    F.createIdentifier("name"),
                    ts.SyntaxKind.ExclamationEqualsToken,
                    F.createNull(),
                  ),
                  F.createBlock(
                    [F.createReturnStatement(F.createIdentifier("name"))],
                    true,
                  ),
                ),
                F.createExpressionStatement(
                  F.createAssignment(
                    F.createIdentifier("prototype"),
                    F.createCallExpression(
                      F.createPropertyAccessExpression(
                        F.createIdentifier("Object"),
                        F.createIdentifier("getPrototypeOf"),
                      ),
                      undefined,
                      [F.createIdentifier("prototype")],
                    ),
                  ),
                ),
              ],
              true,
            ),
          ),
          F.createThrowStatement(
            F.createNewExpression(F.createIdentifier("Error"), undefined, [
              F.createStringLiteral("Cannot find type name."),
            ]),
          ),
        ],
        true,
      ),
    );
  }

  print(): string {
    if (this._typeNameMappings.size > 0) {
      this.ts.addStatement(
        F.createVariableStatement(
          undefined,
          F.createVariableDeclarationList(
            [
              F.createVariableDeclaration(
                F.createIdentifier("typeNameMap"),
                undefined,
                undefined,
                F.createNewExpression(F.createIdentifier("Map"), undefined, []),
              ),
            ],
            ts.NodeFlags.Const,
          ),
        ),
      );

      const typeNameEntries = Array.from(this._typeNameMappings.entries());
      typeNameEntries.sort(([aTypeName], [bTypeName]) =>
        naturalCompare(aTypeName, bTypeName),
      );

      for (const [typeName, className] of typeNameEntries) {
        this.ts.addStatement(
          F.createExpressionStatement(
            F.createCallExpression(
              F.createPropertyAccessExpression(
                F.createIdentifier("typeNameMap"),
                F.createIdentifier("set"),
              ),
              undefined,
              [F.createIdentifier(className), F.createStringLiteral(typeName)],
            ),
          ),
        );
      }
      this.ts.addStatement(this.resolveTypeFunctionDeclaration());
    }

    return this.ts.print();
  }
}

// An annotation as `GratosSchema` holds it: the argument values as written, without defaults.
function annotationOf(directive: ConstDirectiveNode): JsonValue {
  const args: JsonValue = {};
  for (const arg of directive.arguments ?? []) {
    args[arg.name.value] = jsonOf(arg.value);
  }
  return { name: directive.name.value, args };
}

function jsonOf(value: ConstValueNode): JsonValue {
  switch (value.kind) {
    case Kind.NULL:
      return null;
    case Kind.INT:
      return parseInt(value.value, 10);
    case Kind.FLOAT:
      return parseFloat(value.value);
    case Kind.LIST:
      return value.values.map(jsonOf);
    case Kind.OBJECT:
      return Object.fromEntries(
        value.fields.map((field) => [field.name.value, jsonOf(field.value)]),
      );
    default:
      return value.value;
  }
}
