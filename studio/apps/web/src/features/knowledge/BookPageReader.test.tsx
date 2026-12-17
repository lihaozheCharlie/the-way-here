import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { expect, it } from "vitest";
import { BookPageReader } from "./BookPageReader";

it("keeps the foot marked busy until the page and the record list are both in", () => {
  // 刚打开时这一页和生活记录清单都还没回来，纸脚上只有「打开完整页面」：有没有「在生活记录中打开」还定不下来。
  const html = renderToStaticMarkup(<MemoryRouter><BookPageReader pageId="事件/一次搬家" revision={0} onClose={() => undefined} /></MemoryRouter>);
  expect(html).toMatch(/<div class="ovf" aria-busy="true">/);
  expect(html).toContain("打开完整页面");
  expect(html).not.toContain("在生活记录中打开");
});
