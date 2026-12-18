import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import { CreateKnowledgeBaseDialog } from "./KnowledgeBaseOnboarding";

const mocks = vi.hoisted(() => ({ useApi: vi.fn() }));
vi.mock("../../shared/use-api", () => ({ useApi: mocks.useApi }));

const storage = new Map<string, string>();
const localStorageStub: Storage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => { storage.set(key, value); },
  removeItem: (key) => { storage.delete(key); },
  clear: () => storage.clear(),
  key: (index) => [...storage.keys()][index] ?? null,
  get length() { return storage.size; },
};
const sharedLocation = "/anonymous/Library/Mobile Documents/iCloud~com~thewayhere~shared/Documents";
const libraries = [
  { id: "iphone-1a2b3c4d", name: "我的生活", destination: `${sharedLocation}/我的生活` },
  { id: "iphone-2b3c4d5e", name: "第二个", destination: `${sharedLocation}/第二个` },
];
const openShared = async () => undefined;

beforeEach(() => {
  storage.clear();
  vi.stubGlobal("localStorage", localStorageStub);
  vi.stubGlobal("window", { desktop: undefined });
});
afterEach(() => vi.unstubAllGlobals());

/** `data` is what `/api/storage/shared-libraries` returned, still loading when absent; `error` means the request failed. */
function render(data: unknown, error?: string, props: Partial<ComponentProps<typeof CreateKnowledgeBaseDialog>> = {}) {
  mocks.useApi.mockReturnValue({ data, error, loading: !data && !error });
  return renderToStaticMarkup(<CreateKnowledgeBaseDialog onClose={() => undefined} onSubmit={async () => undefined} onOpenExisting={() => undefined} onOpenShared={openShared} {...props} />);
}
const count = (html: string, needle: string) => html.split(needle).length - 1;
const heading = "iPhone 共享位置里的知识库";

describe("libraries the iPhone shared in the new library dialog", () => {
  it("lists each shared library by name with a button that opens it", () => {
    const html = render({ libraries });
    expect(html).toContain(heading);
    expect(count(html, 'class="kb-dialog-shared-name"')).toBe(2);
    expect(html).toContain(`<span class="kb-dialog-shared-name">我的生活</span>`);
    expect(html).toContain(`<span class="kb-dialog-shared-name">第二个</span>`);
    expect(count(html, ">打开</button>")).toBe(2);
    expect(html.indexOf(heading)).toBeGreaterThan(html.indexOf("在另一台 Mac 上已经有知识库？"));
  });

  it("adds nothing while nothing is shared", () => {
    for (const html of [render({ libraries: [] }), render(undefined)]) {
      expect(html).not.toContain(heading);
      expect(html).not.toContain("kb-dialog-shared");
      expect(count(html, ">打开</button>")).toBe(0);
    }
  });

  it("asks for the list only where the desktop can open a shared library", () => {
    render({ libraries });
    expect(mocks.useApi).toHaveBeenLastCalledWith("/api/storage/shared-libraries");
    mocks.useApi.mockClear();
    render(undefined, undefined, { onOpenShared: undefined });
    // An empty URL is the hook's way of fetching nothing.
    expect(mocks.useApi).toHaveBeenLastCalledWith("");
  });

  it("shows no list after a failed request and leaves creating a library untouched", () => {
    const html = render(undefined, "请求失败：500");
    expect(html).not.toContain(heading);
    expect(html).not.toContain('role="alert"');
    expect(html).toMatch(/<input[^>]*id="knowledge-base-name"[^>]*value="我的 The Way Here"/);
    expect(html).not.toMatch(/<(?:input|button)[^>]*disabled/);
    expect(html).toMatch(/<button class="primary-action">创建并开始<\/button>/);
  });

  it("names the list and its buttons in English", () => {
    storage.set("desktop.locale", "en");
    const html = render({ libraries });
    expect(html).toContain("Libraries in the iPhone shared location");
    expect(count(html, ">Open</button>")).toBe(2);
    expect(html).toContain("我的生活");
  });
});
