---
"gratos": patch
---

The `gratos` CLI builds faster: about 1.1× to 1.2× on a 300-model project. It imports Effect's modules by subpath, keeps the answers to the TypeScript symbol lookups it repeats, and reads a program's syntactic diagnostics in one call. Its output is unchanged.
