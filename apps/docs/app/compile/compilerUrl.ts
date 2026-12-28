/**
 * The compiler bundle's address (package.json's `#compiler`): compiler.js, which Vite emits as it is,
 * under a hashed name (`?url&no-inline`: never bundled again as a worker entry). The Vessel app has
 * its own module for it (apps/docs-vessel), whose bundler has no `?url`.
 */
export { default as COMPILER_URL } from "./compiler.js?url&no-inline";
