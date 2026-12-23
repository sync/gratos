// The files Gratos generates for a config. The CLI (src/generate.ts) and the in-memory compile
// (src/compileSource.ts, docs/plan.html "A compile playground", P1) both print through this one
// function, so the playground shows what the CLI writes.
import { dirname, resolve } from "node:path";

import type { GratsConfig } from "./compiler/config/config.ts";
import type { SchemaAndDoc } from "./compiler/lib.ts";
import { printEnumsModule, printExecutableSchema, printGratsSDL } from "./compiler/printSchema.ts";

/** The files Gratos writes for a config, in the order messages list them. */
export const outputs = (
  configPath: string,
  config: GratsConfig,
  build: SchemaAndDoc,
): Array<{ path: string; content: string }> => {
  const directory = dirname(configPath);
  const sdlPath = resolve(directory, config.graphqlSchema);
  const tsPath = resolve(directory, config.tsSchema);
  const files = [
    { path: sdlPath, content: printGratsSDL(build.doc, config) },
    {
      path: tsPath,
      content: printExecutableSchema(build.schema, build.doc, build.resolvers, config, tsPath),
    },
  ];
  if (config.tsClientEnums !== null) {
    const enumsPath = resolve(directory, config.tsClientEnums);
    files.push({ path: enumsPath, content: printEnumsModule(build.schema, config, enumsPath) });
  }
  if (config.EXPERIMENTAL__emitMetadata) {
    files.push({
      path: resolve(directory, config.graphqlSchema.replace(/\.graphql$/, ".json")),
      content: JSON.stringify(build.resolvers, null, 2),
    });
  }
  return files;
};
