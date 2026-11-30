// Facts about the site that its pages show.

/** The repository. */
export const GITHUB = "https://github.com/sync/gratos";

/**
 * Gratos' version: packages/gratos/package.json's, read when the app is built (vite.config.ts
 * defines it). The two packages share one version.
 */
const version: unknown = import.meta.env["GRATOS_VERSION"];
export const VERSION = typeof version === "string" ? version : "";

/** A page's markdown source, as the site serves it (vite.config.ts). */
export const markdownHref = (slug: string): string => `/docs/${slug}.md`;

/** A page's file on main, opened in GitHub's editor. */
export const editHref = (slug: string): string =>
  `${GITHUB}/edit/main/apps/docs/content/${slug}.md`;

/**
 * A text's first sentence: up to its first `.`, `!` or `?` followed by a space (or the end), so a
 * card's description never ends mid-sentence. A text with no such end is returned whole.
 */
export const firstSentence = (text: string): string =>
  /^.*?[.!?](?=\s|$)/s.exec(text.trim())?.[0] ?? text.trim();
