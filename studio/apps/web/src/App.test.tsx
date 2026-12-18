import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { applyAppearance } from "./shared/appearance";
import { FatalError } from "./App";

// 翻译和这一页的措辞都看 <html data-appearance>；node 里没有 document，用例自己投影。afterEach 还原。
function showAs(appearance: "book" | "default") {
  vi.stubGlobal("document", { documentElement: { dataset: {} }, querySelector: () => null });
  applyAppearance(appearance);
}
afterEach(() => { vi.unstubAllGlobals(); });

it("shows the raw error under the default appearance, as it always has", () => {
  showAs("default");
  const html = renderToStaticMarkup(<FatalError message={"Cannot read properties of undefined (reading 'id')"} />);
  expect(html).toContain("页面暂时无法打开");
  expect(html).toMatch(/<p>Cannot read properties of undefined \(reading &#x27;id&#x27;\)<\/p>/);
  expect(html).not.toContain("技术细节");
  expect(html).toContain("重新加载");
});

it("offers a way forward when the page cannot open, and keeps the raw error out of the first thing read", () => {
  showAs("book");
  const html = renderToStaticMarkup(<FatalError message={"Cannot read properties of undefined (reading 'id')"} />);
  expect(html).toContain("页面暂时无法打开");
  expect(html).toContain("这一页翻不开了。");
  expect(html).toContain("重新加载");
  // 原始报错还在页面里，方便报问题时带上，但收在折叠起来的「技术细节」下面。
  expect(html).toMatch(/<details><summary>技术细节<\/summary><pre>Cannot read properties/);
  expect(html.indexOf("这一页翻不开了")).toBeLessThan(html.indexOf("Cannot read properties"));
});
