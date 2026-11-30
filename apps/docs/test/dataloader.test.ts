// The DataLoader guide's snippet (content/snippets/dataloader.ts) settles every queued load: it
// declares its class without exporting it, so the test strips its types and evaluates it.
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

import { describe, expect, it } from "vitest";

type Loader = { load: (key: number) => Promise<string> };
type LoaderClass = new (
  batchLoadFn: (keys: ReadonlyArray<number>) => Promise<Array<string>>,
) => Loader;

const source = stripTypeScriptTypes(
  readFileSync(new URL("../content/snippets/dataloader.ts", import.meta.url), "utf8"),
);
// oxlint-disable-next-line typescript/no-unsafe-type-assertion, typescript/no-unsafe-call -- the snippet exports nothing to type.
const DataLoader = new Function("process", `${source}\nreturn DataLoader;`)(process) as LoaderClass;

describe("the DataLoader guide's snippet", () => {
  it("batches the loads of one tick", async () => {
    const batches: Array<Array<number>> = [];
    const loader = new DataLoader(async (keys) => {
      batches.push([...keys]);
      return keys.map(String);
    });
    expect(await Promise.all([loader.load(1), loader.load(2)])).toEqual(["1", "2"]);
    expect(batches).toEqual([[1, 2]]);
  });

  it("rejects every queued load when the batch function rejects", async () => {
    const loader = new DataLoader(() => Promise.reject(new Error("down")));
    const loads = [loader.load(1), loader.load(2)];
    for (const load of loads) {
      await expect(load).rejects.toThrow("down");
    }
  });

  it("rejects every queued load when the batch function throws", async () => {
    const loader = new DataLoader(() => {
      throw new Error("thrown");
    });
    const loads = [loader.load(1), loader.load(2)];
    for (const load of loads) {
      await expect(load).rejects.toThrow("thrown");
    }
  });
});
