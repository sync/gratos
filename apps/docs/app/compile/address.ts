// The compile playground's code in the page's address (docs/plan.html "A compile playground",
// P5): `/compile#code=<base64url of the UTF-8 source>`. An edit writes it (history.replaceState: no
// new history entry), so a reload keeps the code, and the address is a link that opens it. The
// fragment is never sent to the server: not in a request, not in a Referer.
//
// The option (P6, app/compile/options.ts) rides along: `&fields=non-null`, nothing for the
// default.
//
// It is not compressed: encoding is synchronous, every browser can do it, and a link decodes to no
// more text than it holds. Nothing caps its length, but past LONG_LINK_CHARS the page says some
// apps may cut it.
import { DEFAULT_FIELDS, parseFields } from "./options.ts";
import type { Fields } from "./options.ts";

/** The source, as base64url (no padding) of its UTF-8 bytes. */
export const encodeSource = (source: string): string => {
  let binary = "";
  for (const byte of new TextEncoder().encode(source)) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
};

/** The source `encoded` holds, or undefined when it is not base64url of UTF-8 text. */
export const decodeSource = (encoded: string): string | undefined => {
  if (!/^[\w-]*$/.test(encoded)) {
    return undefined;
  }
  try {
    const binary = atob(encoded.replaceAll("-", "+").replaceAll("_", "/"));
    const bytes = Uint8Array.from(binary, (char) => char.codePointAt(0) ?? 0);
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
};

export type FragmentCode =
  | { readonly kind: "none" }
  | { readonly kind: "code"; readonly source: string; readonly fields: Fields }
  | { readonly kind: "broken" };

/** The code an address's fragment (`#code=…`) holds, if any, and its option. */
export const fragmentCode = (hash: string): FragmentCode => {
  const params = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  const encoded = params.get("code");
  if (encoded === null) {
    return { kind: "none" };
  }
  const source = decodeSource(encoded);
  return source === undefined
    ? { kind: "broken" }
    : { kind: "code", source, fields: parseFields(params.get("fields")) };
};

/** The page's address for `source`, compiled with `fields`. */
export const codeHref = (source: string, fields: Fields = DEFAULT_FIELDS): string =>
  `/compile#code=${encodeSource(source)}${fields === DEFAULT_FIELDS ? "" : `&fields=${fields}`}`;

/**
 * The length, in characters, past which a link may not survive being shared: browsers take
 * megabytes, but a chat app can cut a long link or refuse the message (Discord's limit is 2,000
 * characters a message), and 2,000 is the length long held to be safe everywhere.
 */
export const LONG_LINK_CHARS = 2000;

/** The length of `href`, an absolute link, when it is longer than LONG_LINK_CHARS. */
export const longLinkChars = (href: string): number | undefined =>
  href.length > LONG_LINK_CHARS ? href.length : undefined;

/**
 * Puts `source` in the address, in place of the current history entry. Safari throws past 100
 * calls in 30 s: the address then keeps the last one written.
 */
export const saveToAddress = (source: string, fields: Fields): void => {
  try {
    window.history.replaceState(window.history.state, "", codeHref(source, fields));
  } catch {
    // The next write, after a pause, catches up.
  }
};

/**
 * The current history entry's React Router key (undefined for the entry a load or a pasted link
 * made). An editor writes only to the entry it was mounted on, the GraphQL playground's too.
 */
export const historyKey = (): string | undefined => {
  const state: unknown = window.history.state;
  return typeof state === "object" &&
    state !== null &&
    "key" in state &&
    typeof state.key === "string"
    ? state.key
    : undefined;
};
