// Holds and releases the tests' search gate, as apps/docs/src/host/app.ts does.
import { gate, probing } from "../../../lib/server.server.ts";

export const POST = (request: Request): Response => {
  const url = new URL(request.url);
  if (probing && url.pathname === "/__search-gate/hold") {
    gate.hold();
    const after = Number(url.searchParams.get("releaseAfterMs") ?? "");
    if (Number.isInteger(after) && after > 0) {
      setTimeout(() => {
        gate.release();
      }, after);
    }
    return new Response(null, { status: 204 });
  }
  if (probing && url.pathname === "/__search-gate/release") {
    gate.release();
    return new Response(null, { status: 204 });
  }
  return new Response(null, { status: 404 });
};
