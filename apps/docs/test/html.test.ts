// Which clicks on a page's body links React Router takes (app/components/html.tsx): an ordinary
// click on a same-origin link to another page; the browser keeps every other click.
import { describe, expect, it } from "vitest";

import { clientHref } from "../app/components/html.tsx";

const current = { origin: "http://docs.test", pathname: "/docs/relay", search: "" };

const click = {
  defaultPrevented: false,
  button: 0,
  metaKey: false,
  altKey: false,
  ctrlKey: false,
  shiftKey: false,
};

const link = (href: string, attributes: Record<string, string> = {}) => ({
  href: new URL(href, `${current.origin}${current.pathname}`).href,
  target: attributes["target"] ?? "",
  hasAttribute: (name: string) => Object.hasOwn(attributes, name),
  getAttribute: (name: string) => (name === "href" ? href : (attributes[name] ?? null)),
});

describe("clientHref", () => {
  it("routes an ordinary click on a link to another page, relative or not", () => {
    expect(clientHref(click, link("/docs/relay-ssr"), current)).toBe("/docs/relay-ssr");
    expect(clientHref(click, link("./effect#return-types"), current)).toBe(
      "/docs/effect#return-types",
    );
    expect(clientHref(click, link("/docs/relay-ssr", { target: "_self" }), current)).toBe(
      "/docs/relay-ssr",
    );
  });

  it("leaves modified, non-primary and already handled clicks to the browser", () => {
    for (const modified of [
      { metaKey: true },
      { altKey: true },
      { ctrlKey: true },
      { shiftKey: true },
      { button: 1 },
      { defaultPrevented: true },
    ]) {
      expect(clientHref({ ...click, ...modified }, link("/docs/relay-ssr"), current)).toBe(
        undefined,
      );
    }
  });

  it("leaves fragments of this page, other origins, targets and downloads to the browser", () => {
    expect(clientHref(click, link("#connections"), current)).toBe(undefined);
    expect(clientHref(click, link("/docs/relay#connections"), current)).toBe(undefined);
    expect(clientHref(click, link("https://relay.dev/"), current)).toBe(undefined);
    expect(clientHref(click, link("/docs/relay-ssr", { target: "_blank" }), current)).toBe(
      undefined,
    );
    expect(clientHref(click, link("/docs/relay-ssr", { download: "" }), current)).toBe(undefined);
  });
});
