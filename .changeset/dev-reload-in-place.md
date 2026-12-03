---
"gratos": minor
---

New: `gratos dev [--tsconfig <path>] [--restart] <entry>`, a dev loop that reloads your app in the same process. It keeps a TypeScript session warm, regenerates the schema on each save, and runs your app, where the new `serveDev` from `gratos/dev` serves it: each save that changes the models, the services or the wiring builds a new copy of the app and switches the requests to it, in well under a second (about 60 to 100 ms on the example app, against about 0.9 s for a restart). A failed build answers every request with a 500 `GRATOS_ERROR` until the next good save. A change a reload cannot reach (the entry, a file it loaded only once, `package.json`) restarts the process, and `--restart` restarts it on every save. Importing `gratos/dev` no longer loads TypeScript: `devSchema` and `loadSchema`, which still work as before, load the compiler only when they run.
