import { readdirSync, readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { FileBrowserItem } from "./FileBrowser";

// Vitest hands CSS imports back as empty strings, so read the stylesheets from disk.
const stylesheets = (function collect(directory: URL): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? collect(new URL(`${entry.name}/`, directory)) : entry.name.endsWith(".css") ? [readFileSync(new URL(entry.name, directory), "utf8")] : []);
})(new URL("../", import.meta.url));

it("gives file rows the rule that lets the browser skip off-screen rows", () => {
  const row = /^<(\w+)([^>]*)>/.exec(renderToStaticMarkup(<FileBrowserItem page={{ title: "记录.md", relativePath: "记录.md", excerpt: "摘要" }} active={false} onSelect={() => undefined} />))!;
  const tag = row[1]!, classes = / class="([^"]*)"/.exec(row[2]!)![1]!.split(" ");
  // The rightmost compound of every selector that sets content-visibility, matched against the row's tag and classes.
  const skipping = stylesheets.flatMap(css => [...css.matchAll(/([^{}]+)\{[^{}]*content-visibility:\s*auto/g)].flatMap(([, selectors]) => selectors!.split(",").map(selector => selector.trim().split(/\s*[>+~]\s*/).pop()!)));
  const matches = (compound: string) => (/^([\w-]+)?/.exec(compound)![1] ?? tag) === tag && [...compound.matchAll(/\.[\w-]+/g)].every(([name]) => classes.includes(name.slice(1)));
  expect(skipping.some(matches)).toBe(true);
});
