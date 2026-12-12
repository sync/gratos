import { relative, resolve, join, dirname } from "path";
import { fileURLToPath } from "url";

// Resolver paths share a base in src/compiler and dist/compiler. The browser
// playground stubs out fileURLToPath and resolves paths from its virtual root.
const gratsRoot =
  typeof fileURLToPath === "function"
    ? join(dirname(fileURLToPath(import.meta.url)), "../..")
    : ".";

export function relativePath(absolute: string): string {
  return relative(gratsRoot, absolute);
}
export function resolveRelativePath(relativePath: string): string {
  return resolve(gratsRoot, relativePath);
}
