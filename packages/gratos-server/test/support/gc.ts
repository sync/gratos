// A full garbage collection on demand, for the tests that check what the core keeps reachable.
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

import { flush } from "./http.ts";

setFlagsFromString("--expose-gc");
const isThunk = (value: unknown): value is () => void => typeof value === "function";
const exposed: unknown = runInNewContext("gc");
if (!isThunk(exposed)) {
  throw new Error("--expose-gc did not expose gc()");
}
const gc = exposed;

/** Collects twice, a turn of the event loop apart, so finalizers and weak references settle. */
export const collectGarbage = async (): Promise<void> => {
  gc();
  await flush();
  gc();
};
