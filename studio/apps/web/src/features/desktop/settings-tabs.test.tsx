import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { settingsTabFrom, settingsTabSearch, useSettingsTab, type SettingsTab } from "./settings-tabs";

// 这里没有 DOM 测试环境。树只渲染 null 时 React 只读这几个字段（同 appearance.test.tsx）。
const body = { tagName: "BODY", nodeType: 1 };
class Element {}
const browser = { HTMLIFrameElement: Element, HTMLInputElement: Element, HTMLTextAreaElement: Element, document: { body, activeElement: body } };
const container = { nodeType: 1, tagName: "DIV", ownerDocument: { body, defaultView: browser, addEventListener: () => undefined }, addEventListener: () => undefined };

let seen: { tab: SettingsTab; search: string; action: string } | undefined;
let choose: ((next: SettingsTab) => void) | undefined;
let push: ((to: string) => void) | undefined;
function Probe() {
  const [tab, pick] = useSettingsTab();
  const location = useLocation();
  const action = useNavigationType();
  const navigate = useNavigate();
  useEffect(() => {
    seen = { tab, search: location.search, action };
    choose = pick;
    push = (to) => navigate(to);
  });
  return null;
}

let root: ReturnType<typeof createRoot>;
// 每次按地址新开一页：MemoryRouter 只在挂上去那一刻读 initialEntries。
const render = (address: string) => act(async () => { root.render(<MemoryRouter key={address} initialEntries={[address]}><Probe /></MemoryRouter>); });
const settle = (action: () => void) => act(async () => { action(); await new Promise((resolve) => setTimeout(resolve, 0)); });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("window", browser);
  vi.stubGlobal("document", browser.document);
  seen = undefined;
  root = createRoot(container as unknown as HTMLElement);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  vi.unstubAllGlobals();
});

describe("the settings tab in the address", () => {
  it.each([
    ["?tab=general", "general"], ["?tab=storage", "storage"], ["?tab=ai", "ai"],
    ["", "general"], ["?tab=appearance-unknown", "general"], ["?tab=", "general"],
  ])("reads %s as %s", (search, tab) => {
    expect(settingsTabFrom(search)).toBe(tab);
  });

  it("writes every tab back into the address", () => {
    expect(settingsTabSearch("general")).toBe("?tab=general");
    expect(settingsTabSearch("storage")).toBe("?tab=storage");
    expect(settingsTabSearch("ai")).toBe("?tab=ai");
  });

  it("shows the tab the address names when the page opens", async () => {
    await render("/preferences?tab=ai");
    expect(seen?.tab).toBe("ai");
    await render("/preferences?tab=storage");
    expect(seen?.tab).toBe("storage");
    await render("/preferences");
    expect(seen?.tab).toBe("general");
  });

  it("puts a newly chosen tab into the address by replacing the current entry, not by stacking history", async () => {
    await render("/preferences");
    await settle(() => choose!("storage"));
    expect(seen).toEqual({ tab: "storage", search: "?tab=storage", action: "REPLACE" });
    await settle(() => choose!("ai"));
    expect(seen).toEqual({ tab: "ai", search: "?tab=ai", action: "REPLACE" });
    // 对照：这个探针分得清「替换」和「压栈」，上面看到的 REPLACE 不是它唯一会报的值。
    await settle(() => push!("/preferences?tab=general"));
    expect(seen).toEqual({ tab: "general", search: "?tab=general", action: "PUSH" });
  });
});
