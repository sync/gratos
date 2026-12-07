---
"gratos": patch
---

The compiler is faster on a cold `gratos` run (about 1.25x) and on warm rebuilds of large schemas (about 1.4x on a 300-model project). Warm rebuilds of small projects are about the same speed. Generated files, CLI output and config errors are unchanged.

- Symbol lookups are batched into one TypeScript call.
- The docblock scan skips code that has no `/**`, the invalid-comment check is linear once its ranges are sorted, and each file's extraction is reused while the file is unchanged.
- A plain `gratos`, `gratos --check` or `gratos --tsconfig <path>` run skips loading the CLI framework, and a valid config skips loading the config schema. Every other command or flag goes through the CLI framework as before, and an invalid config through the config schema as before.
