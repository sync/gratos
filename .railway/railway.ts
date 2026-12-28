// The Railway project `gratos`, as Railway Infrastructure as Code (docs/plan.html D0 and D8;
// Config as Code, railway.json, is deprecated). It declares the service `docs`: the image
// the root Dockerfile builds, its healthcheck and its deploy timings, in both environments, and in
// `production` its port. Its custom domain, gratos.dev, is attached in the dashboard: Railway's
// configuration cannot register a custom domain (.railway/README.md). The code itself is uploaded
// by `railway up`
// (.github/workflows/docs-preview.yml and docs-production.yml). How to apply this file is in
// .railway/README.md.
//
// A second service, `docs-vessel`, is the same site on Vessel (apps/docs-vessel; docs/plan.html,
// "The docs site on Vessel, side by side"), beside the first in `preview` only: `production` never
// has it.
//
// The same file is applied to each environment (`preview`, `production`) with that environment's
// project token; `ctx.isEnvironment` tells them apart. One file for the whole project: omitting a
// resource here means deleting it on the next apply (an apply without --confirm-destructive
// refuses to).
//
// A deploy that drops nothing (D8): the new instance takes traffic once /healthz answers; the old
// one keeps serving for overlapSeconds, then gets SIGTERM, and is killed drainingSeconds later.
// The host ends its SSE streams at once on SIGTERM and gives the rest 15 s
// (GRACEFUL_SHUTDOWN_TIMEOUT in apps/docs/src/host.ts), well inside drainingSeconds.
import { defineRailway, preserve, project, service } from "railway/iac";

/** The port the app listens on in production: PORT, set here, and gratos.dev's target port. */
const PRODUCTION_PORT = 8080;

/** The service's settings in every environment. */
const docsSettings = {
  build: { builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
  healthcheck: "/healthz",
  healthcheckTimeout: 60,
  deploy: { overlapSeconds: 20, drainingSeconds: 30 },
} as const;

export default defineRailway((ctx) => {
  const docs = ctx.isEnvironment("production")
    ? service("docs", {
        ...docsSettings,
        env: {
          PORT: String(PRODUCTION_PORT),
          // Set by hand on the service (Honeycomb's endpoint and key): kept as they are, never
          // written here. Without them, the site exports no traces.
          OTEL_EXPORTER_OTLP_ENDPOINT: preserve(),
          OTEL_EXPORTER_OTLP_HEADERS: preserve(),
        },
      })
    : service("docs", docsSettings);

  if (ctx.isEnvironment("production")) {
    return project("gratos", { resources: [docs] });
  }

  const vessel = service("docs-vessel", {
    ...docsSettings,
    build: { builder: "DOCKERFILE", dockerfilePath: "apps/docs-vessel/Dockerfile" },
  });
  return project("gratos", { resources: [docs, vessel] });
});
