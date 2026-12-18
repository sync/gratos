# gratos

An Effect-native reimplementation of [Grats](https://github.com/captbaritone/grats), with a
small plugin-based GraphQL server core and an Effect layer that runs every resolver in the
request's fiber context. The documentation is at [gratos.dev](https://gratos.dev).

- [`packages/gratos`](packages/gratos): the compiler (`gratos`, CLI `gratos`). It reads
  `Effect.Effect` and `Stream.Stream` return types.
- [`packages/gratos-server`](packages/gratos-server): the GraphQL server core and its plugins
  (`gratos-server`), and the Effect layer (`gratos-server/effect`).
- [`examples/orders`](examples/orders): the example app. Its README adds a resolver in five steps
  (write, generate, nothing, guard, test) and lists the rules for a new resolver.

Coding agents can learn Gratos from its skill, [`skills/gratos`](skills/gratos/SKILL.md):
`npx skills add sync/gratos --skill gratos`.

The Effect chapter of the docs is
[`packages/gratos/llm-docs/gratos/effect.md`](packages/gratos/llm-docs/gratos/effect.md).
The approved build plan is in [`docs/plan.html`](docs/plan.html). Agent and contributor rules
are in [`AGENTS.md`](AGENTS.md).

```sh
npm i -g pnpm@12.26.0   # Node 26 has no corepack
pnpm install
pnpm check              # format, lint, typecheck, test, codegen check
```
