// The schema as the compiler builds it: GraphQL type system definitions whose nodes know where in
// the app's TypeScript they come from, and what Gratos learned about them there. The node shapes
// and kinds are graphql-js' (MIT, see NOTICE), cut down to what a schema needs.
//
// Metadata is a property of its node: it survives the compiler's immutable updates, where a side
// table keyed by node would not.
import type { ResolverSignature } from "../compiler/resolverSignature.ts";

export const Kind = {
  NAME: "Name",
  DOCUMENT: "Document",
  INT: "IntValue",
  FLOAT: "FloatValue",
  STRING: "StringValue",
  BOOLEAN: "BooleanValue",
  NULL: "NullValue",
  ENUM: "EnumValue",
  LIST: "ListValue",
  OBJECT: "ObjectValue",
  OBJECT_FIELD: "ObjectField",
  ARGUMENT: "Argument",
  DIRECTIVE: "Directive",
  NAMED_TYPE: "NamedType",
  LIST_TYPE: "ListType",
  NON_NULL_TYPE: "NonNullType",
  SCALAR_TYPE_DEFINITION: "ScalarTypeDefinition",
  OBJECT_TYPE_DEFINITION: "ObjectTypeDefinition",
  FIELD_DEFINITION: "FieldDefinition",
  INPUT_VALUE_DEFINITION: "InputValueDefinition",
  INTERFACE_TYPE_DEFINITION: "InterfaceTypeDefinition",
  UNION_TYPE_DEFINITION: "UnionTypeDefinition",
  ENUM_TYPE_DEFINITION: "EnumTypeDefinition",
  ENUM_VALUE_DEFINITION: "EnumValueDefinition",
  INPUT_OBJECT_TYPE_DEFINITION: "InputObjectTypeDefinition",
  DIRECTIVE_DEFINITION: "DirectiveDefinition",
  OBJECT_TYPE_EXTENSION: "ObjectTypeExtension",
  INTERFACE_TYPE_EXTENSION: "InterfaceTypeExtension",
} as const;

/** A range of a TypeScript source file. */
export interface Location {
  readonly start: number;
  readonly end: number;
  readonly source: { readonly name: string; readonly body: string };
}

/** Synthesized roots have no corresponding TypeScript node. */
export type TsIdentifier = -1 | (number & { readonly __brand: "TsIdentifier" });

/** Where the app exports what a definition was read from. */
export interface ExportDefinition {
  readonly tsModulePath: string;
  readonly exportName: string | null;
}

interface Located {
  readonly loc?: Location | undefined;
}

interface Described extends Located {
  readonly description?: StringValueNode | undefined;
  readonly name: NameNode;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
}

export interface NameNode extends Located {
  readonly kind: typeof Kind.NAME;
  readonly value: string;
  /** Identifies the node in the compiler's lookup tables. */
  readonly tsIdentifier: TsIdentifier;
}

export interface DocumentNode {
  readonly kind: typeof Kind.DOCUMENT;
  readonly definitions: ReadonlyArray<DefinitionNode>;
}

// ---- Values ----

export interface IntValueNode extends Located {
  readonly kind: typeof Kind.INT;
  readonly value: string;
}

export interface FloatValueNode extends Located {
  readonly kind: typeof Kind.FLOAT;
  readonly value: string;
}

export interface StringValueNode extends Located {
  readonly kind: typeof Kind.STRING;
  readonly value: string;
  readonly block?: boolean | undefined;
}

export interface BooleanValueNode extends Located {
  readonly kind: typeof Kind.BOOLEAN;
  readonly value: boolean;
}

export interface NullValueNode extends Located {
  readonly kind: typeof Kind.NULL;
}

export interface EnumValueNode extends Located {
  readonly kind: typeof Kind.ENUM;
  readonly value: string;
}

export interface ConstListValueNode extends Located {
  readonly kind: typeof Kind.LIST;
  readonly values: ReadonlyArray<ConstValueNode>;
}

export interface ConstObjectValueNode extends Located {
  readonly kind: typeof Kind.OBJECT;
  readonly fields: ReadonlyArray<ConstObjectFieldNode>;
}

export interface ConstObjectFieldNode extends Located {
  readonly kind: typeof Kind.OBJECT_FIELD;
  readonly name: NameNode;
  readonly value: ConstValueNode;
}

export type ConstValueNode =
  | IntValueNode
  | FloatValueNode
  | StringValueNode
  | BooleanValueNode
  | NullValueNode
  | EnumValueNode
  | ConstListValueNode
  | ConstObjectValueNode;

export interface ConstArgumentNode extends Located {
  readonly kind: typeof Kind.ARGUMENT;
  readonly name: NameNode;
  readonly value: ConstValueNode;
}

export interface ConstDirectiveNode extends Located {
  readonly kind: typeof Kind.DIRECTIVE;
  readonly name: NameNode;
  readonly arguments?: ReadonlyArray<ConstArgumentNode> | undefined;
  /** The directive was added by Gratos. */
  readonly isAmbiguous?: boolean;
}

// ---- Type references ----

export interface NamedTypeNode extends Located {
  readonly kind: typeof Kind.NAMED_TYPE;
  readonly name: NameNode;
}

export interface ListTypeNode extends Located {
  readonly kind: typeof Kind.LIST_TYPE;
  readonly type: TypeNode;
  /** Written as an AsyncIterable, which every field of `Subscription` returns. */
  readonly isAsyncIterable?: boolean;
  /**
   * Written as Effect's `Stream.Stream`. Such a list is also `isAsyncIterable`, and
   * validateFields rejects it outside `Subscription`.
   */
  readonly isEffectStream?: boolean;
}

export interface NonNullTypeNode extends Located {
  readonly kind: typeof Kind.NON_NULL_TYPE;
  readonly type: NamedTypeNode | ListTypeNode;
}

export type TypeNode = NamedTypeNode | ListTypeNode | NonNullTypeNode;

// ---- Definitions ----

export interface FieldDefinitionNode extends Described {
  readonly kind: typeof Kind.FIELD_DEFINITION;
  readonly arguments?: ReadonlyArray<InputValueDefinitionNode> | undefined;
  readonly type: TypeNode;
  /** What backs the field, with types that may not be resolved yet. */
  readonly resolver?: ResolverSignature;
  readonly killsParentOnException?: NameNode | undefined;
  /**
   * The field's resolver (or property) returns `Effect.Effect` directly, so it always gets a
   * generated resolve method, for the Effect layer to wrap.
   */
  readonly returnsEffect?: boolean;
  /**
   * The field is an optional method (`name?(): T`). A source may omit it, so its explicit resolve
   * calls it with `?.`.
   */
  readonly optionalMethod?: boolean;
}

export interface InputValueDefinitionNode extends Described {
  readonly kind: typeof Kind.INPUT_VALUE_DEFINITION;
  readonly type: TypeNode;
  readonly defaultValue?: ConstValueNode | undefined;
}

export interface EnumValueDefinitionNode extends Described {
  readonly kind: typeof Kind.ENUM_VALUE_DEFINITION;
  /** The value's name in the TypeScript enum. */
  readonly tsName?: string | undefined;
}

interface TypeDefinition extends Described {
  /** Made by resolving a generic type. */
  readonly wasSynthesized?: boolean;
}

export interface ScalarTypeDefinitionNode extends TypeDefinition {
  readonly kind: typeof Kind.SCALAR_TYPE_DEFINITION;
  /** `null` for a built-in scalar, or one that no module exports. */
  readonly exported: ExportDefinition | null;
}

export interface ObjectTypeDefinitionNode extends TypeDefinition {
  readonly kind: typeof Kind.OBJECT_TYPE_DEFINITION;
  readonly interfaces?: ReadonlyArray<NamedTypeNode> | undefined;
  readonly fields?: ReadonlyArray<FieldDefinitionNode> | undefined;
  readonly hasTypeNameField: boolean;
  readonly exported?: ExportDefinition | undefined;
}

export interface InterfaceTypeDefinitionNode extends TypeDefinition {
  readonly kind: typeof Kind.INTERFACE_TYPE_DEFINITION;
  readonly interfaces?: ReadonlyArray<NamedTypeNode> | undefined;
  readonly fields?: ReadonlyArray<FieldDefinitionNode> | undefined;
}

export interface UnionTypeDefinitionNode extends TypeDefinition {
  readonly kind: typeof Kind.UNION_TYPE_DEFINITION;
  readonly types?: ReadonlyArray<NamedTypeNode> | undefined;
}

export interface EnumTypeDefinitionNode extends TypeDefinition {
  readonly kind: typeof Kind.ENUM_TYPE_DEFINITION;
  readonly values?: ReadonlyArray<EnumValueDefinitionNode> | undefined;
  readonly exported?: ExportDefinition | undefined;
}

export interface InputObjectTypeDefinitionNode extends TypeDefinition {
  readonly kind: typeof Kind.INPUT_OBJECT_TYPE_DEFINITION;
  readonly fields?: ReadonlyArray<InputValueDefinitionNode> | undefined;
}

export interface DirectiveDefinitionNode extends Described {
  readonly kind: typeof Kind.DIRECTIVE_DEFINITION;
  readonly arguments?: ReadonlyArray<InputValueDefinitionNode> | undefined;
  readonly repeatable: boolean;
  readonly locations: ReadonlyArray<NameNode>;
}

export interface ObjectTypeExtensionNode extends Described {
  readonly kind: typeof Kind.OBJECT_TYPE_EXTENSION;
  readonly interfaces?: ReadonlyArray<NamedTypeNode> | undefined;
  readonly fields?: ReadonlyArray<FieldDefinitionNode> | undefined;
  /** Whether this may extend an interface: only the resolved types tell. */
  readonly mayBeInterface?: boolean;
}

export interface InterfaceTypeExtensionNode extends Described {
  readonly kind: typeof Kind.INTERFACE_TYPE_EXTENSION;
  readonly interfaces?: ReadonlyArray<NamedTypeNode> | undefined;
  readonly fields?: ReadonlyArray<FieldDefinitionNode> | undefined;
}

export type TypeDefinitionNode =
  | ScalarTypeDefinitionNode
  | ObjectTypeDefinitionNode
  | InterfaceTypeDefinitionNode
  | UnionTypeDefinitionNode
  | EnumTypeDefinitionNode
  | InputObjectTypeDefinitionNode;

/** The two extensions the compiler makes: a field declared by a function, on a type. */
export type DefinitionNode =
  | TypeDefinitionNode
  | DirectiveDefinitionNode
  | ObjectTypeExtensionNode
  | InterfaceTypeExtensionNode;

export type ASTNode =
  | NameNode
  | DocumentNode
  | ConstValueNode
  | ConstObjectFieldNode
  | ConstArgumentNode
  | ConstDirectiveNode
  | TypeNode
  | FieldDefinitionNode
  | InputValueDefinitionNode
  | EnumValueDefinitionNode
  | DefinitionNode;

const BUILT_IN_SCALARS = new Set(["Int", "Float", "String", "Boolean", "ID"]);

export const isBuiltInScalar = (name: string): boolean => BUILT_IN_SCALARS.has(name);

export const isTypeDefinition = (node: DefinitionNode): node is TypeDefinitionNode =>
  node.kind !== Kind.DIRECTIVE_DEFINITION &&
  node.kind !== Kind.OBJECT_TYPE_EXTENSION &&
  node.kind !== Kind.INTERFACE_TYPE_EXTENSION;

/** The type a reference names, beneath its list and non-null wrappers. */
export const namedTypeOf = (type: TypeNode): NamedTypeNode => {
  let named = type;
  while (named.kind !== Kind.NAMED_TYPE) {
    named = named.type;
  }
  return named;
};
