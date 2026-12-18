import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { Dreams } from "./BookDreams";

const mocks = vi.hoisted(() => ({ useApi: vi.fn() }));
vi.mock("../../shared/use-api", () => ({ useApi: mocks.useApi }));

const workspace = { knowledgeBaseId: "demo", decisions: [], described: [], collection: { favorites: [], insights: [] } };

function render(path = "/dreams") {
  return renderToStaticMarkup(<MemoryRouter initialEntries={[path]}><Dreams knowledgeBaseId="demo" /></MemoryRouter>);
}

it("keeps the dream list on screen and reports a failed refresh", () => {
  mocks.useApi.mockImplementation((url: string) => ({ data: url.startsWith("/api/dreams/workspace") ? workspace : { points: [], runs: [] }, loading: false, refreshError: "网络中断" }));
  const html = render();
  expect(html).toContain('role="alert"');
  // 没刷新成是一句手记口气的话，旧内容还在；不摆服务端的原文。
  expect(html).toContain("刚才没能刷新知识库，下面仍是上次打开的内容。");
  expect(html).not.toContain("网络中断");
  expect(html).toContain("我的梦境");
});
