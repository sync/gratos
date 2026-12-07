import type * as ts from "#typescript";
import type { GratsConfig } from "../effect/config.ts";

export type { GratsConfig };

export type ParsedCommandLineGrats = Omit<ts.ParsedCommandLine, "raw"> & {
  raw: {
    grats: GratsConfig;
  };
};

export type ConfigSpec = {
  description?: string;
  typeName: string;
  properties: {
    [propertyName: string]: {
      description: string;
      type: { kind: "string" } | { kind: "longString" } | { kind: "boolean" };
      nullable: boolean;
      default: string | boolean | null;
      experimental?: boolean;
    };
  };
};
