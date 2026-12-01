---
"gratos": minor
"gratos-server": minor
---

The generated schema writes the directive annotations of every schema element in `extensions.gratos.directives`, beside Gratos' own markers, instead of `extensions.grats.directives`. Update the code that reads them together with the regenerated schema: a reader that still looks under `extensions.grats` finds nothing (a permission check written that way would leave its field unguarded). `gratos/dev` renames `GratsDevError` (and its `_tag`) to `GratosDevError`, and the error code of the 500 answer while a save is broken from `GRATS_ERROR` to `GRATOS_ERROR`. The example app's environment variable is `GRATOS_DEV`.
