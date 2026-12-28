// The servers: time per page and pages per second, at 1, 16 and 64 clients, for a docs page, home
// and the changelog, uncompressed and as a browser asks; the memory held after that; and the time
// from its launch to its first page. Each round starts both sites afresh, in turns.
//
//   node bench/server.ts [rounds] [ms a measure]
import { Agent, get } from "node:http";

import { quantile, record, report, turns, withSite } from "./sites.ts";
import type { Results } from "./sites.ts";

const rounds = Number(process.argv[2] ?? 8);
const measureMs = Number(process.argv[3] ?? 1500);

const PAGES = { "a docs page": "/docs/getting-started", home: "/", changelog: "/changelog" };
const ENCODINGS = { uncompressed: "identity", "as a browser asks": "gzip, deflate, br, zstd" };
const CLIENTS = [1, 16, 64];

const time = (url: string, agent: Agent, encoding: string): Promise<number> =>
  new Promise((resolve, reject) => {
    const from = performance.now();
    get(url, { agent, headers: { "accept-encoding": encoding, accept: "text/html" } }, (answer) => {
      answer.resume();
      answer.once("error", reject);
      answer.once("end", () => {
        if (answer.statusCode === 200) {
          resolve(performance.now() - from);
        } else {
          reject(new Error(`${url}: ${String(answer.statusCode)}`));
        }
      });
    }).once("error", reject);
  });

/** Has `clients` ask for `url`, one page after the other, for `ms`. */
const load = async (url: string, encoding: string, clients: number, ms: number) => {
  const agent = new Agent({ keepAlive: true, maxSockets: clients });
  const times: Array<number> = [];
  const from = performance.now();
  await Promise.all(
    Array.from({ length: clients }, async () => {
      while (performance.now() - from < ms) {
        times.push(await time(url, agent, encoding));
      }
    }),
  );
  const elapsed = performance.now() - from;
  agent.destroy();
  return { median: quantile(times, 0.5), perSecond: (times.length / elapsed) * 1000 };
};

const ready: Results = new Map();
const memory: Results = new Map();
const times: Results = new Map();
const rates: Results = new Map();

for (let round = 0; round < rounds; round += 1) {
  for (const name of turns(round)) {
    await withSite(name, async (site) => {
      record(ready, "from launch to a docs page's first 200", name, site.ready);
      for (const path of Object.values(PAGES)) {
        for (const encoding of Object.values(ENCODINGS)) {
          await load(`${site.origin}${path}`, encoding, 16, measureMs / 2);
        }
      }
      for (const [page, path] of Object.entries(PAGES)) {
        for (const [how, encoding] of Object.entries(ENCODINGS)) {
          for (const clients of CLIENTS) {
            const what = `${page}, ${how}, ${clients} client${clients === 1 ? "" : "s"}`;
            const { median, perSecond } = await load(
              `${site.origin}${path}`,
              encoding,
              clients,
              measureMs,
            );
            record(times, what, name, median);
            record(rates, what, name, perSecond);
          }
        }
      }
      record(memory, "after the run", name, site.memory());
    });
  }
}
report("Time per page", "ms", times);
report("Pages per second", "pages/s", rates);
report("Memory", "MB", memory);
report("Start", "ms", ready);
