// The commit a deploy uploaded, which /healthz reports (docs/plan.html D8, "Railway"): the deploy
// workflows (docs-production.yml, docs-preview.yml) write it into apps/docs/deploy-commit.txt in
// the tree they upload, never into the repository, and the Dockerfile copies that file into the
// runtime image. Without the file (dev, the tests, CI's image, a local docker build), or with
// anything in it but a full commit SHA, the host reports "unknown".
import { readFileSync } from "node:fs";

/** The file the deploy writes, relative to apps/docs. */
export const COMMIT_FILE = "deploy-commit.txt";

/** What /healthz reports when no deploy wrote the commit. */
export const UNKNOWN_COMMIT = "unknown";

const SHA = /^[0-9a-f]{40}$/;

/** The commit in `file`, read once, or UNKNOWN_COMMIT. */
export const readCommit = (file: URL | string): string => {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return UNKNOWN_COMMIT;
  }
  const commit = text.trim();
  return SHA.test(commit) ? commit : UNKNOWN_COMMIT;
};
