// The TypeScript 5.9.2 implementation of the `#typescript` facade: a pass-through to the
// `typescript-baseline` devDependency. The parity run (vitest.parity.config.ts) loads it, so the
// same engine code runs on both TypeScripts, and so does the docs site's compiler build
// (apps/docs/compiler.vite.config.ts), which finds `typescript-baseline` through this package's
// dependencies: a browser runs TypeScript 5.9.2, not TypeScript 7. The CLI never does.
// oxlint-disable-next-line import/export -- typescript-baseline is CommonJS; Node and Vite expose its named exports.
export * from "typescript-baseline";
