// Hostile requests (docs/plan.html, "gqqql", G4 "Hostile input"): each in a process of its own with
// 256 MB, at the server's default limits but for maxQueryLength, which is off, as graphql-js' limit
// on reused fragments is. Each is answered or refused within a second of CPU time, and refused if
// graphql-js refuses it.
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

import { CASES } from "./support/hostile.ts";
import type { HangAnswer, HostileAnswer } from "./support/hostile.ts";

const run = promisify(execFile);

/** The compiled modules, which every process loads again. */
const COMPILE_CACHE = join(tmpdir(), "gratos-hostile-test");

const inProcess = async <Answer>(engine: string, name: string): Promise<Answer> => {
  const { stdout } = await run(
    process.execPath,
    ["--max-old-space-size=256", join(import.meta.dirname, "support/hostile.ts"), engine, name],
    { timeout: 20_000, env: { ...process.env, NODE_COMPILE_CACHE: COMPILE_CACHE } },
  );
  // oxlint-disable-next-line typescript/no-unsafe-return -- the script's own answer.
  return JSON.parse(stdout);
};

const LIMIT_MS = 1000;

/**
 * Whether graphql-js refuses it for what it says. It also gives up on two kinds that the engine
 * answers in time: "Validation aborted." (too many fields to compare) and its own stack overflow.
 */
const refusedByGraphqlJs = async (name: string): Promise<boolean> => {
  try {
    const { refused, error } = await inProcess<HostileAnswer>("graphql-js", name);
    return refused && !/^Validation aborted|^Maximum call stack size exceeded/.test(error ?? "");
  } catch {
    return false;
  }
};

// A busy computer can only add time, so a case is too slow when it is three times in a row.
describe("a hostile document", { timeout: 60_000, retry: 2 }, () => {
  it.concurrent.each(Object.keys(CASES))("%s", async (name) => {
    const answer = await inProcess<HostileAnswer>("gratos", name);
    expect(answer.ms).toBeLessThan(LIMIT_MS);
    // A case the server refuses for its size alone tests nothing else.
    expect(answer.error ?? "").not.toMatch(/more than 10000 tokens|body is larger|characters long/);
    // Asked only when it matters: each process takes time from the suites that run beside this one.
    expect(answer.refused || !(await refusedByGraphqlJs(name))).toBe(true);
  });

  it("an exponential tree of fragments takes no longer than on graphql-js", async () => {
    const ours = await inProcess<HostileAnswer>("gratos", "exponential 17");
    const js = await inProcess<HostileAnswer>("graphql-js", "exponential 17");
    expect(ours).toMatchObject({ refused: false });
    expect(ours.ms).toBeLessThan(js.ms);
  });
});

describe("a client that leaves a source which hangs", { timeout: 60_000 }, () => {
  it("in next(): the client is released, and the source closed once", async () => {
    const answer = await inProcess<HangAnswer>("hang", "next()");
    expect(answer.ms).toBeLessThan(LIMIT_MS);
    expect(answer).toMatchObject({ returns: 1, endedBefore: true });
  });

  it("in return(): the client is released, and the cancel still waits for the cleanup", async () => {
    const answer = await inProcess<HangAnswer>("hang", "return()");
    expect(answer.ms).toBeLessThan(LIMIT_MS);
    expect(answer).toMatchObject({ returns: 1, endedBefore: false, endedAfter: true });
  });
});
