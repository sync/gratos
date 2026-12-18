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
// `gratos dev` stopped by its process group signals the app twice: the group's SIGTERM, then the
// supervisor's. Effect's runMain removes its own listener just before it exits, so a second signal
// landing there would kill the process before it writes its recording. This listener outlives it.
process.on("SIGTERM", () => {});
process.on("exit", () => {
  const output = process.env["GRATOS_RECORD_MODULES"];
  if (output !== undefined) {
    const file =
      process.env["GRATOS_RECORD_MODULES_BY_PID"] === "1" ? `${output}.${process.pid}` : output;
    writeFileSync(file, JSON.stringify([...urls]));
  }
});
