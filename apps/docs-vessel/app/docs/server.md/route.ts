// The markdown of the page "server": Vessel refuses a file of that name in public/, where the other
// pages' are (scripts/prepare.ts).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const markdown = readFileSync(resolve("../docs/content/server.md"), "utf8");

export const GET = (): Response =>
  new Response(markdown, { headers: { "content-type": "text/markdown; charset=utf-8" } });
