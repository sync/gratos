// How scripts/deploy-check.ts counts one subscription it read to its end: its status and its
// GraphQL-over-SSE body. A stream ends `completed` only when it carries `event: complete` and no
// `next` payload holds GraphQL errors (the server sends a failed source's error, then complete).

/** One subscription's end, as the deploy check counts it. */
export type SubscriptionOutcome =
  | { readonly kind: "completed" }
  /** Ended without `event: complete`: closeStreams() ended it, and the client subscribes again. */
  | { readonly kind: "endedEarly" }
  /** A 503 SERVER_SHUTTING_DOWN: the old instance refused it, and the client subscribes again. */
  | { readonly kind: "shuttingDown" }
  | { readonly kind: "failed"; readonly reason: string };

/** The events of a GraphQL-over-SSE body: each event's name and its data lines, joined. */
const events = (text: string): ReadonlyArray<{ readonly event: string; readonly data: string }> =>
  text
    .replaceAll(/\r\n?/g, "\n")
    .split("\n\n")
    .flatMap((block) => {
      let event = "message";
      const data: Array<string> = [];
      for (const line of block.split("\n")) {
        const colon = line.indexOf(":");
        if (colon === 0 || line === "") {
          continue;
        }
        const field = colon === -1 ? line : line.slice(0, colon);
        const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
        if (field === "event") {
          event = value;
        } else if (field === "data") {
          data.push(value);
        }
      }
      return data.length === 0 && event === "message" ? [] : [{ event, data: data.join("\n") }];
    });

/** The first GraphQL error message in a payload, if it has errors. */
const firstError = (payload: unknown): string | undefined => {
  if (typeof payload !== "object" || payload === null || !("errors" in payload)) {
    return undefined;
  }
  const { errors } = payload;
  if (!Array.isArray(errors) || errors.length === 0) {
    return undefined;
  }
  const error: unknown = errors[0];
  return typeof error === "object" && error !== null && "message" in error
    ? String(error.message)
    : "an error without a message";
};

export const subscriptionOutcome = (status: number, text: string): SubscriptionOutcome => {
  if (status === 503 && text.includes("SERVER_SHUTTING_DOWN")) {
    return { kind: "shuttingDown" };
  }
  if (status !== 200) {
    return { kind: "failed", reason: `HTTP ${status}` };
  }
  if (text.includes("PERSISTED_DOCUMENT_NOT_FOUND")) {
    return {
      kind: "failed",
      reason: "documentId not trusted: this checkout is not the deployed build",
    };
  }
  let completed = false;
  for (const { event, data } of events(text)) {
    if (event === "complete") {
      completed = true;
    } else if (event === "next") {
      let payload: unknown;
      try {
        payload = JSON.parse(data);
      } catch {
        return { kind: "failed", reason: "a next event's data is not JSON" };
      }
      const message = firstError(payload);
      if (message !== undefined) {
        return { kind: "failed", reason: `errors: ${message}` };
      }
    }
  }
  return completed ? { kind: "completed" } : { kind: "endedEarly" };
};
