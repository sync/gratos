// The two fonts every page starts with, which the site's own host preloads
// (apps/docs/app/root.tsx): without that, the text is laid out again once they arrive. Vessel names
// a font by its content and tells only its stylesheets that name, so it is read from them, as the
// server starts. In dev nothing is preloaded.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const FAMILIES = ["Instrument Sans Variable", "Bricolage Grotesque Variable"];

const stylesheets = (): string => {
  const directory = resolve(".vessel/build/client");
  try {
    return readdirSync(directory)
      .filter((name) => name.endsWith(".css"))
      .map((name) => readFileSync(resolve(directory, name), "utf8"))
      .join("\n");
  } catch {
    return "";
  }
};

/** The address of the upright Latin face of each family. */
const addresses = (css: string): ReadonlyArray<string> => {
  const faces = [...css.matchAll(/@font-face\s*\{[^}]*\}/g)].map(([face]) => face);
  return FAMILIES.flatMap((family) => {
    const latin = faces.find(
      (face) =>
        face.includes(family) &&
        !face.includes("italic") &&
        /unicode-range:\s*U\+0000-00FF/.test(face),
    );
    const file = /url\("?\.\/([^")]+\.woff2)"?\)/.exec(latin ?? "")?.[1];
    return file === undefined ? [] : [`/_bless/${file}`];
  });
};

export const FONTS = process.env.NODE_ENV === "production" ? addresses(stylesheets()) : [];
