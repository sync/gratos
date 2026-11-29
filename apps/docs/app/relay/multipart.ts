// Reads a GraphQL response body part by part: a multipart/mixed body (gratos-server's
// incremental delivery) yields each part's JSON as soon as its closing delimiter arrives; any
// other body is one JSON result.

/** The multipart boundary of a Content-Type, or undefined when it is not multipart/mixed. */
const boundaryOf = (contentType: string | null): string | undefined => {
  if (contentType === null || !/^\s*multipart\/mixed\b/i.test(contentType)) {
    return undefined;
  }
  const match = /;\s*boundary=(?:"([^"]*)"|([^;\s]*))/i.exec(contentType);
  return match?.[1] ?? match?.[2] ?? "-";
};

/** The body of one part (its headers, a blank line, then the body). */
const bodyOf = (raw: string): string => {
  const blank = raw.indexOf("\r\n\r\n");
  return blank === -1 ? raw : raw.slice(blank + 4);
};

/** The JSON text of each part of `response`'s body, in order (the caller parses it). */
export async function* readParts(response: Response): AsyncGenerator<string, void, undefined> {
  const boundary = boundaryOf(response.headers.get("content-type"));
  if (boundary === undefined || response.body === null) {
    yield await response.text();
    return;
  }
  const delimiter = `\r\n--${boundary}`;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  // The body starts with a delimiter (a CRLF before it makes the first one match like the rest).
  let buffer = "\r\n";
  let started = false;
  try {
    for (;;) {
      let index = buffer.indexOf(delimiter);
      while (index !== -1) {
        const segment = buffer.slice(0, index);
        buffer = buffer.slice(index + delimiter.length);
        if (started && segment.trim() !== "") {
          yield bodyOf(segment);
        }
        started = true;
        if (buffer.startsWith("--")) {
          return;
        }
        index = buffer.indexOf(delimiter);
      }
      const chunk = await reader.read();
      if (chunk.done) {
        return;
      }
      buffer += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
