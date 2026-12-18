import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyAppearance, appearancePreferenceKey, currentAppearance, readAppearance, useAppearance, writeAppearance, type Appearance } from "./appearance";

// 这里没有 DOM 测试环境。树只渲染 null 时 React 只读这几个字段（同 use-api.test.tsx）。
const body = { tagName: "BODY", nodeType: 1 };
class Element {}
const listeners = new Map<string, Set<() => void>>();
const themeColor = { content: "", setAttribute(name: string, value: string) { if (name === "content") this.content = value; } };
const html = { dataset: {} as Record<string, string> };
const browser = {
  event: undefined, HTMLIFrameElement: Element, HTMLInputElement: Element, HTMLTextAreaElement: Element,
  document: { body, activeElement: body, documentElement: html, querySelector: () => themeColor },
  addEventListener: (type: string, listener: () => void) => { listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)); },
  removeEventListener: (type: string, listener: () => void) => { listeners.get(type)?.delete(listener); },
  dispatchEvent: (event: { type: string }) => { for (const listener of [...listeners.get(event.type) ?? []]) listener(); return true; },
};
const container = { nodeType: 1, tagName: "DIV", ownerDocument: { body, defaultView: browser, addEventListener: () => undefined }, addEventListener: () => undefined };
let store = new Map<string, string>();

let seen: Appearance | undefined;
let choose: ((next: Appearance) => void) | undefined;
function Probe() {
  const [appearance, setAppearance] = useAppearance();
  useEffect(() => { seen = appearance; choose = setAppearance; });
  return null;
}
let root: ReturnType<typeof createRoot>;
const render = () => act(async () => { root.render(<Probe />); });
const settle = (action: () => void) => act(async () => { action(); await new Promise((resolve) => setTimeout(resolve, 0)); });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("window", browser);
  vi.stubGlobal("document", browser.document);
  store = new Map();
  vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } });
  listeners.clear();
  themeColor.content = "";
  delete html.dataset.appearance;
  seen = undefined;
  choose = undefined;
  applyAppearance("default");
  root = createRoot(container as unknown as HTMLElement);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  vi.unstubAllGlobals();
});

describe("appearance", () => {
  it("reads the notebook only when that is what was stored", () => {
    expect(readAppearance()).toBe("default");
    store.set(appearancePreferenceKey, "default");
    expect(readAppearance()).toBe("default");
    store.set(appearancePreferenceKey, "book");
    expect(readAppearance()).toBe("book");
    store.set(appearancePreferenceKey, "notebook");
    expect(readAppearance()).toBe("default");
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); } });
    expect(readAppearance()).toBe("default");
  });

  it("projects the appearance onto the page root and the window color", () => {
    applyAppearance("book");
    expect(html.dataset.appearance).toBe("book");
    expect(themeColor.content).toBe("#c99d6b");
    expect(currentAppearance()).toBe("book");
    applyAppearance("default");
    expect(html.dataset.appearance).toBe("default");
    expect(themeColor.content).toBe("#f3f7fd");
    expect(currentAppearance()).toBe("default");
  });

  it("stores the choice, projects it and tells every open view", () => {
    let told = 0;
    browser.addEventListener("desktop-preference", () => { told += 1; });
    writeAppearance("book");
    expect(store.get(appearancePreferenceKey)).toBe("book");
    expect(html.dataset.appearance).toBe("book");
    expect(told).toBe(1);
  });

  it("lets a mounted view follow the stored choice without being reopened", async () => {
    await render();
    expect(seen).toBe("default");
    // 偏好在别处改了（另一个窗口、桌面端的偏好面板）：storage 事件。
    store.set(appearancePreferenceKey, "book");
    await settle(() => { browser.dispatchEvent(new Event("storage")); });
    expect(seen).toBe("book");
    expect(html.dataset.appearance).toBe("book");
    // 从这个视图里切换：存、投影、通知都在同一步里。
    await settle(() => { choose!("default"); });
    expect(seen).toBe("default");
    expect(store.get(appearancePreferenceKey)).toBe("default");
    expect(html.dataset.appearance).toBe("default");
  });
});
