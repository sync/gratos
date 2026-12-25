import { Kind } from "../../graphql/ast.ts";
import type { DocumentNode, EnumTypeDefinitionNode } from "../../graphql/ast.ts";
import * as ts from "#typescript";
import type { GratsConfig } from "../config/config.ts";
import { nullThrows } from "../utils/helpers.ts";
import TSAstBuilder from "./TSAstBuilder.ts";

const F = ts.factory;

// Given the schema's definitions, returns TypeScript code that exports all enums
// as a single object mapping enum names to their TypeScript values.
export function codegenEnums(
  doc: DocumentNode,
  config: GratsConfig,
  destination: string,
): string {
  const codegen = new EnumCodegen(doc, config, destination);
  return codegen.generate();
}

class EnumCodegen {
  ts: TSAstBuilder;
  _enumImports: Map<
    string,
    { tsModulePath: string; exportName: string | null; localName: string }
  > = new Map();

  private _doc: DocumentNode;
  constructor(
    _doc: DocumentNode,
    config: GratsConfig,
    destination: string,
  ) {
    this._doc = _doc;
    this.ts = new TSAstBuilder(destination, config.importModuleSpecifierEnding);
  }

  generate(): string {
    const enumTypes = this._doc.definitions.filter(
      (node) => node.kind === Kind.ENUM_TYPE_DEFINITION,
    );

    // Collect enum export information and import statements
    for (const enumType of enumTypes) {
      this.collectEnumExports(enumType);
    }

    // Generate the enums export object
    this.generateEnumsObject(enumTypes);

    return this.ts.print();
  }

  private collectEnumExports(enumType: EnumTypeDefinitionNode): void {
    // Validation guarantees that each enum is exported.
    const exported = nullThrows(enumType.exported);

    const localName = `${enumType.name.value}Enum`;
    this._enumImports.set(enumType.name.value, {
      tsModulePath: exported.tsModulePath,
      exportName: exported.exportName,
      localName,
    });

    // Import the enum
    this.ts.importUserConstruct(
      exported.tsModulePath,
      exported.exportName,
      localName,
      false,
    );
  }

  private generateEnumsObject(enumTypes: EnumTypeDefinitionNode[]): void {
    // All enums should have import information at this point
    const enumProperties = enumTypes.map((enumType) => {
      const { localName } = nullThrows(this._enumImports.get(enumType.name.value));
      return F.createPropertyAssignment(
        enumType.name.value,
        F.createIdentifier(localName),
      );
    });

    // Create the exported enums object
    this.ts.addStatement(
      F.createVariableStatement(
        [F.createModifier(ts.SyntaxKind.ExportKeyword)],
        F.createVariableDeclarationList(
          [
            F.createVariableDeclaration(
              "enums",
              undefined,
              undefined,
              F.createObjectLiteralExpression(enumProperties, true),
            ),
          ],
          ts.NodeFlags.Const,
        ),
      ),
    );

    // Also export individual enums for convenience
    for (const enumType of enumTypes) {
      const { localName } = nullThrows(this._enumImports.get(enumType.name.value));
      this.ts.addStatement(
        F.createExportDeclaration(
          undefined,
          false,
          F.createNamedExports([
            F.createExportSpecifier(false, localName, enumType.name.value),
          ]),
        ),
      );
    }
  }
}
