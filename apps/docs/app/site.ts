// Facts about the site that its pages show.

/** The repository. */
export const GITHUB = "https://github.com/sync/gratos";

/** A page's markdown source, as the site serves it (vite.config.ts). */
export const markdownHref = (slug: string): string => `/docs/${slug}.md`;

/** A page's file on main, opened in GitHub's editor. */
export const editHref = (slug: string): string =>
  `${GITHUB}/edit/main/apps/docs/content/${slug}.md`;
