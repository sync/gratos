// The deployment a deploy uploaded, which /healthz reports (docs/plan.html D8, "Railway"): the
// deploy workflows (docs-production.yml, docs-preview.yml) write apps/docs/deploy.json,
// `{ "commit": "<sha>", "deploy": "<run id>-<run attempt>" }`, into the tree they upload, never
// into the repository, and the Dockerfile copies that file into the runtime image. The workflows
// wait until /healthz reports both: the commit alone would match at once on a re-run of the commit
// already live, while its new upload still builds, and the deploy id is unique to each run and
// each re-run of it. Without the file (dev, the tests, CI's image, a local docker build), or
// unless both values are valid, the host reports "unknown" for both.
import { readFileSync } from "node:fs";

import { Option, Schema } from "effect";

/** What /healthz reports. */
export interface Deployment {
  /** The commit the deploy uploaded: a full SHA, or "unknown". */
  readonly commit: string;
  /** The deploy workflow's `<run id>-<run attempt>`, or "unknown". */
  readonly deploy: string;
}

/** The file the deploy writes, relative to apps/docs. */
export const DEPLOYMENT_FILE = "deploy.json";

/** What /healthz reports when no deploy wrote the file. */
export const UNKNOWN_DEPLOYMENT: Deployment = { commit: "unknown", deploy: "unknown" };

/** The file's JSON: a full lowercase commit SHA and `<run id>-<run attempt>`, both required. */
const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      commit: Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/)),
      deploy: Schema.String.check(Schema.isPattern(/^[0-9]+-[0-9]+$/)),
    }),
  ),
);

/** The deployment in `file`, read once, or UNKNOWN_DEPLOYMENT. */
export const readDeployment = (file: URL | string): Deployment => {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return UNKNOWN_DEPLOYMENT;
  }
  return Option.match(decode(text), {
    onNone: () => UNKNOWN_DEPLOYMENT,
    onSome: ({ commit, deploy }) => ({ commit, deploy }),
  });
};
