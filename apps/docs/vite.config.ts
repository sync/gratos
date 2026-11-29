// The React Router app's build. Relay's graphql tags are compiled by babel-plugin-relay, which
// runs through @rolldown/plugin-babel ahead of React Router's own plugin: Vite 8 has no Babel by
// default. In framework mode reactRouter() takes the place of @vitejs/plugin-react (it compiles
// JSX and adds React Refresh itself), so there is no react() here (D0 findings).
//
// The server build leaves gratos-server, effect and graphql external, so the host process and
// the build share one copy of each: their module state (gratos-server's per-request maps, the
// Effect layer's route state) is never split between two instances.
import { reactRouter } from "@react-router/dev/vite";
import babel from "@rolldown/plugin-babel";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    babel({
      include: /[/\\]app[/\\].+\.tsx?(?:$|\?)/,
      plugins: [
        [
          "babel-plugin-relay",
          {
            artifactDirectory: new URL("src/generated/relay", import.meta.url).pathname,
            eagerEsModules: true,
          },
        ],
      ],
    }),
    reactRouter(),
  ],
  ssr: { external: ["gratos-server", "effect", "graphql"] },
  // Relay is CommonJS: pre-bundled up front, so the first page in dev does not wait for Vite to
  // discover it and reload.
  optimizeDeps: { include: ["react-relay", "relay-runtime"] },
});
