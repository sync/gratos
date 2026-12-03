// A `node --import` preload that records the URL of every module the process resolves (ESM
// imports and CommonJS requires) and writes them as JSON to $GRATOS_RECORD_MODULES on exit, or,
// with GRATOS_RECORD_MODULES_BY_PID=1 (several processes, through NODE_OPTIONS), to
// $GRATOS_RECORD_MODULES.<pid>.
import { writeFileSync } from "node:fs";
import { registerHooks } from "node:module";

const urls = new Set<string>();
registerHooks({
  resolve: (specifier, context, nextResolve) => {
    const result = nextResolve(specifier, context);
    urls.add(result.url);
    return result;
  },
});
process.on("exit", () => {
  const output = process.env["GRATOS_RECORD_MODULES"];
  if (output !== undefined) {
    const file =
      process.env["GRATOS_RECORD_MODULES_BY_PID"] === "1" ? `${output}.${process.pid}` : output;
    writeFileSync(file, JSON.stringify([...urls]));
  }
});
