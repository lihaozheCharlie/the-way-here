import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PhoneSharingPreferences } from "./PhoneSharingPreferences";

const mocks = vi.hoisted(() => ({ useApi: vi.fn() }));
vi.mock("../../shared/use-api", () => ({ useApi: mocks.useApi }));
afterEach(() => vi.unstubAllGlobals());

const status = (values: Partial<{ knowledgeBaseId: string; autoBuild: boolean; shared: boolean; waiting: number }> = {}) => ({ knowledgeBaseId: "personal", autoBuild: true, shared: true, waiting: 0, ...values });
const render = (data: unknown, error?: string) => {
  mocks.useApi.mockReturnValue({ data, error, loading: !data && !error });
  return renderToStaticMarkup(<PhoneSharingPreferences />);
};
const count = (html: string, needle: string) => html.split(needle).length - 1;

describe("iPhone sharing in preferences", () => {
  it("reports a shared library and leaves the automatic build switched on", () => {
    vi.stubGlobal("window", { desktop: { moveStorageToPhone: async () => true } });
    const html = render(status());
    expect(html).toContain("知识库已在 iPhone 共享位置");
    expect(html).not.toContain("移到 iPhone 共享位置…");
    expect(html).toContain('role="switch" checked=""');
    expect(html).not.toContain("等待构建");
    expect(html).toContain("知识库空闲时自动开始");
  });

  it("offers the move to the shared location only when the desktop can perform it", () => {
    vi.stubGlobal("window", { desktop: { moveStorageToPhone: async () => true } });
    const html = render(status({ shared: false }));
    expect(count(html, "<button")).toBe(1);
    expect(html).toContain("移到 iPhone 共享位置…");
    // In a browser the location is the person's own to manage.
    vi.stubGlobal("window", {});
    const browser = render(status({ shared: false }));
    expect(count(browser, "<button")).toBe(0);
    expect(browser).not.toContain("移到 iPhone 共享位置…");
  });

  it("shows the switched-off state and what is still waiting", () => {
    vi.stubGlobal("window", {});
    const html = render(status({ autoBuild: false, waiting: 3 }));
    expect(html).not.toContain('role="switch" checked=""');
    expect(html).toContain("3 份 iPhone 记录等待构建");
  });

  it("does not promise an automatic build while the switch is off", () => {
    vi.stubGlobal("window", {});
    const html = render(status({ autoBuild: false }));
    expect(html).toContain("已关闭。iPhone 的记录只登记，不构建。");
    expect(html).not.toContain("知识库空闲时自动开始");
  });

  it("explains a failed load instead of showing controls", () => {
    vi.stubGlobal("window", {});
    const html = render(undefined, "知识库清单无法读取");
    expect(html).toContain("知识库清单无法读取");
    expect(html).not.toContain('role="switch"');
  });
});
