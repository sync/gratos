// The Railway project `gratos`, as Railway Infrastructure as Code (docs/plan.html D0; Config as
// Code, railway.json, is deprecated). It declares the one service, `docs`: the image the root
// Dockerfile builds, its healthcheck, and nothing else. The code itself is uploaded by
// `railway up` (.github/workflows/docs-preview.yml), and the service's generated
// *.up.railway.app domain is made with `railway domain`: Railway's IaC leaves generated domains
// out. How to apply this file is in .railway/README.md.
//
// One file for the whole project: omitting a resource here means deleting it on the next apply
// (an apply without --confirm-destructive refuses to). Production is D8's.
import { defineRailway, project, service } from "railway/iac";

export default defineRailway(() => {
  const docs = service("docs", {
    build: { builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
    healthcheck: "/",
    healthcheckTimeout: 60,
  });

  return project("gratos", { resources: [docs] });
});
