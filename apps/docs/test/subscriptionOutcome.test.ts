// How scripts/deploy-check.ts counts one search subscription it read to its end
// (scripts/subscriptionOutcome.ts): a stream whose events carry GraphQL errors is a failure, even
// when it ends with `event: complete`.
import { describe, expect, it } from "vitest";

import { subscriptionOutcome } from "../scripts/subscriptionOutcome.ts";

const next = (payload: unknown) => `event: next\ndata: ${JSON.stringify(payload)}\n\n`;
const COMPLETE = "event: complete\ndata:\n\n";

describe("subscriptionOutcome", () => {
  it("counts a stream of results that ends with complete as completed", () => {
    expect(subscriptionOutcome(200, `${next({ data: { search: [] } })}${COMPLETE}`)).toEqual({
      kind: "completed",
    });
  });

  it("counts a stream with an errors payload as a failure, complete or not", () => {
    const failed = next({ errors: [{ message: "search failed" }] });
    for (const text of [`${next({ data: { search: [] } })}${failed}${COMPLETE}`, failed]) {
      expect(subscriptionOutcome(200, text)).toEqual({
        kind: "failed",
        reason: "errors: search failed",
      });
    }
  });

  it("counts a next event whose data is not JSON as a failure", () => {
    expect(subscriptionOutcome(200, `event: next\ndata: {\n\n${COMPLETE}`)).toEqual({
      kind: "failed",
      reason: "a next event's data is not JSON",
    });
  });

  it("reads CRLF line ends and data split over several lines", () => {
    const text = `event: next\r\ndata: {"errors":\r\ndata: [{"message":"split"}]}\r\n\r\n${COMPLETE}`;
    expect(subscriptionOutcome(200, text)).toEqual({ kind: "failed", reason: "errors: split" });
  });

  it("counts an end without complete, a 503 SERVER_SHUTTING_DOWN, and other statuses", () => {
    expect(subscriptionOutcome(200, next({ data: { search: [] } }))).toEqual({
      kind: "endedEarly",
    });
    expect(
      subscriptionOutcome(
        503,
        JSON.stringify({ errors: [{ extensions: { code: "SERVER_SHUTTING_DOWN" } }] }),
      ),
    ).toEqual({ kind: "shuttingDown" });
    expect(subscriptionOutcome(502, "bad gateway")).toEqual({ kind: "failed", reason: "HTTP 502" });
    expect(
      subscriptionOutcome(
        200,
        `${next({ errors: [{ message: "x", extensions: { code: "PERSISTED_DOCUMENT_NOT_FOUND" } }] })}${COMPLETE}`,
      ),
    ).toEqual({
      kind: "failed",
      reason: "documentId not trusted: this checkout is not the deployed build",
    });
  });
});
