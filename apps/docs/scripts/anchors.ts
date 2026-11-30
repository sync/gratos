// A heading's anchor (scripts/content.ts): its text, lowercased, with runs of other characters
// as one dash, unique on its page.

/** A heading's text as an anchor: lowercased, runs of other characters as one dash. */
export const slugify = (text: string): string =>
  text
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "");

/**
 * The anchor of a heading whose page has used the anchors in `used` (which it joins): a suffix
 * advances past every anchor already used, so "Setup", "Setup" and "Setup-1" get setup, setup-1
 * and setup-1-1.
 */
export const anchorOf = (text: string, used: Set<string>): string => {
  const base = slugify(text);
  let anchor = base;
  for (let suffix = 1; used.has(anchor); suffix += 1) {
    anchor = `${base}-${suffix}`;
  }
  used.add(anchor);
  return anchor;
};
