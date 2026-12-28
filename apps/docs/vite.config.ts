// The React Router app's build. Relay's graphql tags are compiled by babel-plugin-relay, which
// runs through @rolldown/plugin-babel ahead of React Router's own plugin: Vite 8 has no Babel by
// default. In framework mode reactRouter() takes the place of @vitejs/plugin-react (it compiles
// JSX and adds React Refresh itself), so there is no react() here (D0 findings).
//
// The server build leaves gratos-server, effect and graphql external, so the host process and
// the build share one copy of each: their module state (gratos-server's per-request maps, the
// Effect layer's route state) is never split between two instances.
//
// Each page's markdown is served as it is at /docs/<slug>.md ("Copy page as Markdown"): written
// into the client build as a static file, which the host serves before React Router, and served
// by Vite's middleware in dev.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { reactRouter } from "@react-router/dev/vite";
import babel, { defineRolldownBabelPreset } from "@rolldown/plugin-babel";
import { defineConfig } from "vite";
import type { Plugin } from "vite";

const contentDir = new URL("content/", import.meta.url);

/** Gratos' version, which the header shows (app/version.ts). */
const gratosVersion = (): string => {
  const manifest: unknown = JSON.parse(
    readFileSync(new URL("../../packages/gratos/package.json", import.meta.url), "utf8"),
  );
  return typeof manifest === "object" &&
    manifest !== null &&
    "version" in manifest &&
    typeof manifest.version === "string"
    ? manifest.version
    : "";
};

/** Every page's slug, from content/nav.json. */
const slugs = (): ReadonlyArray<string> => {
  const nav: unknown = JSON.parse(readFileSync(new URL("nav.json", contentDir), "utf8"));
  const sections =
    typeof nav === "object" && nav !== null && "sections" in nav && Array.isArray(nav.sections)
      ? nav.sections
      : [];
  return sections.flatMap((section: unknown) =>
    typeof section === "object" &&
    section !== null &&
    "pages" in section &&
    Array.isArray(section.pages)
      ? section.pages.filter((slug): slug is string => typeof slug === "string")
      : [],
  );
};

const markdownOf = (slug: string): string =>
  readFileSync(new URL(`${slug}.md`, contentDir), "utf8");

/** /docs/<slug>.md: a page's markdown source. */
const pageMarkdown = (): Plugin => ({
  name: "docs:page-markdown",
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const slug = /^\/docs\/([a-z0-9-]+)\.md$/.exec(request.url?.split("?")[0] ?? "")?.[1];
      if (slug === undefined || !slugs().includes(slug)) {
        next();
        return;
      }
      response.setHeader("content-type", "text/markdown; charset=utf-8");
      response.end(markdownOf(slug));
    });
  },
  applyToEnvironment: (environment) => environment.name === "client",
  generateBundle() {
    for (const slug of slugs()) {
      this.emitFile({ type: "asset", fileName: `docs/${slug}.md`, source: markdownOf(slug) });
    }
  },
});

const relayPreset = defineRolldownBabelPreset({
  preset: () => ({
    plugins: [
      [
        "babel-plugin-relay",
        {
          artifactDirectory: fileURLToPath(new URL("src/generated/relay", import.meta.url)),
          eagerEsModules: true,
        },
      ],
    ],
  }),
  rolldown: {
    filter: {
      id: /[/\\]app[/\\].+\.tsx?(?:$|\?)/,
      code: /\bgraphql\s*`/,
    },
  },
});

/**
 * Modules statically imported by entry.client or root (never route-only modules). Kept by hand:
 * an import added to, or removed from, app/root.tsx or app/entry.client.tsx belongs here too (a
 * module missing from the list only falls back to Rolldown's default chunking).
 */
const ROOT_SHARED =
  /[/\\](?:node_modules[/\\](?:react-router|cookie|set-cookie-parser|turbo-stream)[/\\]|apps[/\\]docs[/\\](?:app[/\\](?:components[/\\](?:boot\.ts|drawer\.tsx|logo\.tsx|marked\.tsx|searchPalette\.tsx|shell\.tsx|staleBuild\.tsx|theme\.tsx)|relay[/\\](?:convert\.ts|convertV02\.ts|environment\.ts|eventStream\.ts|fetchGraphQL\.ts|multipart\.ts)|search[/\\](?:recent\.ts|session\.ts)|host\.ts|reload\.ts|site\.ts|version\.ts)|src[/\\](?:services[/\\]searchQuery\.ts|generated[/\\]relay[/\\]searchPaletteSubscription\.graphql\.ts))$)/;

export default defineConfig(() => ({
  plugins: [
    babel({
      include: /[/\\]app[/\\].+\.tsx?(?:$|\?)/,
      presets: [relayPreset],
    }),
    reactRouter(),
    pageMarkdown(),
  ],
  define: { "import.meta.env.GRATOS_VERSION": JSON.stringify(gratosVersion()) },
  build: {
    // Keep font files external so Vite never base64-inlines small unicode-range subsets (such as
    // Victor Mono's <4 KiB Vietnamese woff2 files) into the render-blocking stylesheet; every
    // subset stays available on demand via unicode-range.
    assetsInlineLimit: (filePath) => (/\.woff2?(?:$|\?)/i.test(filePath) ? false : undefined),
    reportCompressedSize: false,
  },
  environments: {
    client: {
      build: {
        rolldownOptions: {
          output: {
            // Consolidate Relay and root-shared modules into two stable chunks instead of a dozen
            // tiny shared files, keeping every route-only module and route chunk separate.
            codeSplitting: {
              groups: [
                {
                  name: "relay",
                  test: /[/\\]node_modules[/\\](?:react-relay|relay-runtime|fbjs|invariant|@babel)[/\\]/,
                  priority: 20,
                },
                {
                  name: "shared",
                  test: ROOT_SHARED,
                  priority: 10,
                },
              ],
            },
          },
        },
      },
    },
  },
  ssr: { external: ["gratos-server", "effect"] },
  // Relay is CommonJS: pre-bundled up front, so the first page in dev does not wait for Vite to
  // discover it and reload.
  optimizeDeps: { include: ["react-relay", "relay-runtime"] },
}));
