import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { Dreams } from "./Dreams";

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
  expect(html).toContain("网络中断");
  expect(html).toContain("我的梦境");
});
