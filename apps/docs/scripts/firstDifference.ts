// Where two versions of a generated JSON file first differ, for a `--check` that fails
// (scripts/content.ts): the JSON path, named by its page's slug when it is in one, a short excerpt
// of the expected and the actual text around it, and both files' lengths. A check that fails on
// CI only then says what it saw, instead of only that the file is out of date.
import { isJsonList, isJsonObject, parseJson } from "../app/relay/convert.ts";
import type { JsonValue as Json } from "../app/relay/convert.ts";

/** Characters of context an excerpt shows on each side of the difference. */
const CONTEXT = 40;

const parse = (text: string): { readonly value: Json } | undefined => {
  try {
    return { value: parseJson(text) };
  } catch {
    return undefined;
  }
};

interface Found {
  /** The keys and indexes from the root to the first value that differs. */
  readonly path: ReadonlyArray<string | number>;
  readonly expected: Json | undefined;
  readonly actual: Json | undefined;
}

/** The first place, in the expected value's order, where `actual` is not `expected`. */
const firstDifferent = (
  expected: Json | undefined,
  actual: Json | undefined,
  path: ReadonlyArray<string | number>,
): Found | undefined => {
  if (isJsonList(expected) && isJsonList(actual)) {
    for (let index = 0; index < Math.max(expected.length, actual.length); index += 1) {
      const found = firstDifferent(expected[index], actual[index], [...path, index]);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  }
  if (isJsonObject(expected) && isJsonObject(actual)) {
    const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual)])];
    for (const key of keys) {
      const found = firstDifferent(expected[key], actual[key], [...path, key]);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  }
  return expected === actual ? undefined : { path, expected, actual };
};

/** `pages[3].html`, from its keys and indexes. */
const pathText = (path: ReadonlyArray<string | number>): string =>
  path
    .map((step, position) =>
      typeof step === "number" ? `[${step}]` : position === 0 ? step : `.${step}`,
    )
    .join("") || "(the root)";

/** The slug of the page the path is in (an item of the index's `pages`), if it is in one. */
const pageOf = (root: Json, path: ReadonlyArray<string | number>): string | undefined => {
  const [list, index] = path;
  if (list !== "pages" || typeof index !== "number" || !isJsonObject(root)) {
    return undefined;
  }
  const pages = root["pages"];
  const page = isJsonList(pages) ? pages[index] : undefined;
  const slug = isJsonObject(page) ? page["slug"] : undefined;
  return typeof slug === "string" ? slug : undefined;
};

/** The first index at which two strings differ (the shorter's length when one starts the other). */
const firstIndex = (a: string, b: string): number => {
  let index = 0;
  while (index < a.length && index < b.length && a[index] === b[index]) {
    index += 1;
  }
  return index;
};

/** `text` around `at`, on one line, with … where it is cut. */
const excerpt = (text: string, at: number): string => {
  const start = Math.max(0, at - CONTEXT);
  const end = Math.min(text.length, at + CONTEXT);
  // Line breaks and tabs escaped, so the excerpt stays on its line.
  const shown = text
    .slice(start, end)
    .replaceAll("\\", String.raw`\\`)
    .replaceAll("\n", String.raw`\n`)
    .replaceAll("\r", String.raw`\r`)
    .replaceAll("\t", String.raw`\t`);
  return `${start > 0 ? "…" : ""}${shown}${end < text.length ? "…" : ""}`;
};

/**
 * A value as the excerpt shows it: a string as is, anything else as JSON, or (missing). `json`
 * shows a string as JSON too: when the two values' types differ, so 2 and "2" read apart.
 */
const asText = (value: Json | undefined, json: boolean): string =>
  value === undefined ? "" : typeof value === "string" && !json ? value : JSON.stringify(value);

/**
 * What a failing check prints after its first line: where `actual` (the committed file, or
 * undefined when there is none) first differs from `expected` (what the generator would write),
 * an excerpt of each around that place, and both lengths.
 */
export const describeDifference = (expected: string, actual: string | undefined): string => {
  const lengths = `Lengths: expected ${expected.length}, actual ${actual === undefined ? "none (no file)" : actual.length}.`;
  if (actual === undefined) {
    return `The file is missing.\n${lengths}`;
  }
  const parsedExpected = parse(expected);
  const parsedActual = parse(actual);
  const found =
    parsedExpected !== undefined && parsedActual !== undefined
      ? firstDifferent(parsedExpected.value, parsedActual.value, [])
      : undefined;
  if (found === undefined || parsedExpected === undefined) {
    // Not JSON, or the same JSON written differently: the first character that differs.
    const at = firstIndex(expected, actual);
    const line = expected.slice(0, at).split("\n").length;
    return [
      `First difference at character ${at} (line ${line}${parsedActual === undefined ? "; the file is not JSON" : ""}):`,
      `  expected: ${excerpt(expected, at)}`,
      `  actual:   ${excerpt(actual, at)}`,
      lengths,
    ].join("\n");
  }
  const json =
    found.expected !== undefined &&
    found.actual !== undefined &&
    typeof found.expected !== typeof found.actual;
  const expectedText = asText(found.expected, json);
  const actualText = asText(found.actual, json);
  const at = firstIndex(expectedText, actualText);
  const page =
    pageOf(parsedExpected.value, found.path) ?? pageOf(parsedActual?.value ?? null, found.path);
  return [
    `First difference at ${pathText(found.path)}${page === undefined ? "" : ` (page "${page}")`}, character ${at}:`,
    `  expected: ${found.expected === undefined ? "(missing)" : excerpt(expectedText, at)}`,
    `  actual:   ${found.actual === undefined ? "(missing)" : excerpt(actualText, at)}`,
    lengths,
  ].join("\n");
};
