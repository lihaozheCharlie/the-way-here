import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VaultInfo } from "@the-way-here/shared";
import { AppShell } from "./AppShell";
import { InspectorProvider } from "../features/desktop/InspectorContext";

const mocks = vi.hoisted(() => ({ useApi: vi.fn() }));
vi.mock("../shared/use-api", () => ({ useApi: mocks.useApi }));
vi.mock("../features/collaboration/Collaboration", () => ({ AgentDock: () => null }));

const storage = new Map<string, string>();
const localStorageStub: Storage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => { storage.set(key, value); },
  removeItem: (key) => { storage.delete(key); },
  clear: () => storage.clear(),
  key: (index) => [...storage.keys()][index] ?? null,
  get length() { return storage.size; },
};
const vault = { knowledgeBaseId: "demo", knowledgeBases: [{ id: "demo", name: "演示 Wiki" }] } as VaultInfo;
const gated = ["/capture", "/dreams", "/predict-self"];

function main(path: string) {
  const [pathname, search = ""] = path.split("?");
  vi.stubGlobal("location", { search: search && `?${search}`, pathname });
  const html = renderToStaticMarkup(<MemoryRouter initialEntries={[path]}><InspectorProvider><AppShell revision={0} /></InspectorProvider></MemoryRouter>);
  return html.slice(html.indexOf("<main"), html.indexOf("</main>"));
}

beforeEach(() => {
  storage.clear();
  vi.stubGlobal("localStorage", localStorageStub);
  vi.stubGlobal("window", { desktop: undefined, innerWidth: 1280 });
  vi.stubGlobal("location", { search: "", pathname: "/capture" });
});
afterEach(() => vi.unstubAllGlobals());

describe("knowledge base gate in the shell", () => {
  it.each(gated)("shows the failure and a retry when the vault cannot be read on %s", (path) => {
    mocks.useApi.mockReturnValue({ data: undefined, loading: false, error: "知识库配置无法读取" });
    const html = main(path);
    expect(html).toContain('role="alert"');
    expect(html).toContain("暂时无法读取知识库，请刷新重试。");
    expect(html).toContain("知识库配置无法读取");
    expect(html).toMatch(/<button[^>]*>重试<\/button>/);
    expect(html).not.toContain("正在打开知识库…");
  });

  it("uses the English copy for the failure", () => {
    storage.set("desktop.locale", "en");
    mocks.useApi.mockReturnValue({ data: undefined, loading: false, error: "知识库配置无法读取" });
    const html = main("/dreams");
    expect(html).toContain("Couldn’t read the library right now. Refresh and try again.");
    expect(html).toContain("The library settings can’t be read");
    expect(html).toMatch(/<button[^>]*>Try again<\/button>/);
    expect(html).not.toContain("Opening the library…");
  });

  it("says in English when the dream belongs to another library", () => {
    storage.set("desktop.locale", "en");
    const libraries = { name: "Demo library", knowledgeBaseId: "demo", knowledgeBases: [{ id: "demo", name: "Demo library" }, { id: "personal", name: "Personal" }] } as VaultInfo;
    mocks.useApi.mockImplementation((url: string) => ({ data: url === "/api/vault" ? libraries : undefined, loading: false }));
    const other = main("/dreams?knowledgeBaseId=personal");
    expect(other).toContain("This dream is in another library");
    expect(other).toMatch(/<button[^>]*>Open dreams in “Personal”</);
    const missing = main("/dreams?knowledgeBaseId=nowhere");
    expect(missing).toContain("The library for this dream can’t be found");
    expect(missing).toContain("Back to dreams");
  });

  it("keeps saying the library is opening while the vault is still loading", () => {
    mocks.useApi.mockReturnValue({ data: undefined, loading: true });
    for (const path of gated) {
      const html = main(path);
      expect(html).toContain("正在打开知识库…");
      expect(html).not.toContain('role="alert"');
    }
  });

  it("renders the route once the vault is loaded", () => {
    mocks.useApi.mockImplementation((url: string) => ({ data: url === "/api/vault" ? vault : undefined, loading: false }));
    for (const path of gated) {
      const html = main(path);
      expect(html).not.toContain("正在打开知识库…");
      expect(html).not.toContain("暂时无法读取知识库");
    }
    expect(main("/dreams")).toContain("今晚，在哪里入梦？");
  });
});

describe("the preferences page follows the address", () => {
  beforeEach(() => { mocks.useApi.mockImplementation((url: string) => ({ data: url === "/api/vault" ? vault : undefined, loading: url !== "/api/vault" })); });

  it("opens on General and keeps the storage groups off it when the address names no tab", () => {
    const html = main("/preferences");
    expect(html).toContain('id="language-heading"');
    expect(html).toContain('class="preferences-footnote"');
    expect(html).not.toContain('id="storage-heading"');
    expect(html).not.toContain('id="phone-sharing-heading"');
  });

  it("opens the tab the address names, the AI one included as before", () => {
    const storage = main("/preferences?tab=storage");
    expect(storage).toContain('id="storage-heading"');
    expect(storage).toContain('id="phone-sharing-heading"');
    expect(storage).not.toContain('id="language-heading"');
    expect(main("/preferences?tab=ai")).toContain('id="ai-heading"');
    expect(main("/preferences?tab=no-such-tab")).toContain('id="language-heading"');
  });
});
