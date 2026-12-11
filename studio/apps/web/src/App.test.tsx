import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { FatalError } from "./App";

it("offers a way forward when the page cannot open, and keeps the raw error out of the first thing read", () => {
  const html = renderToStaticMarkup(<FatalError message={"Cannot read properties of undefined (reading 'id')"} />);
  expect(html).toContain("页面暂时无法打开");
  expect(html).toContain("这一页翻不开了。");
  expect(html).toContain("重新加载");
  // 原始报错还在页面里，方便报问题时带上，但收在折叠起来的「技术细节」下面。
  expect(html).toMatch(/<details><summary>技术细节<\/summary><pre>Cannot read properties/);
  expect(html.indexOf("这一页翻不开了")).toBeLessThan(html.indexOf("Cannot read properties"));
});
