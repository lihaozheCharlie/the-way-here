import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyAppearance, appearancePreferenceKey } from "../../shared/appearance";
import { BookPreferences } from "./BookPreferences";
import type { SettingsTab } from "./settings-tabs";

let store = new Map<string, string>();
beforeEach(() => {
  store = new Map([[appearancePreferenceKey, "book"]]);
  vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } });
  vi.stubGlobal("window", { location: { search: "" }, desktop: undefined, addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => true });
  // 手记外观下跑：存下来的偏好给 useAppearance() 看，<html> 上的投影给翻译看。
  vi.stubGlobal("document", { documentElement: { dataset: {} }, querySelector: () => null });
  applyAppearance("book");
});
afterEach(() => vi.unstubAllGlobals());

const render = (tab: SettingsTab, notebooks?: "笔记本列表") => renderToStaticMarkup(<BookPreferences revision={0} tab={tab} onTabChange={() => undefined} onClose={() => undefined} notebooks={notebooks} />);
/** 活页纸页签栏里的各个页签，按显示顺序，后面跟它是不是选中的那一个；页签栏排在页签面板前面，面板里的语言分段不算。 */
const tabs = (html: string) => html.slice(0, html.indexOf('role="tabpanel"')).match(/<button[^>]*role="tab"[^>]*>.*?<\/button>/g)!.map((button) => `${button.replace(/<[^>]*>/g, "").trim()} ${/aria-selected="true"/.test(button)}`);
const at = (html: string, needle: string) => { const index = html.indexOf(needle); expect(index, `${needle} should be on the page`).toBeGreaterThan(0); return index; };

describe("tabs on the notebook preferences sheet", () => {
  it("offers the tabs in a fixed order and marks the open one", () => {
    expect(tabs(render("general"))).toEqual(["通用 true", "外观 false", "存储 false", "AI 助手 false"]);
    expect(tabs(render("appearance"))).toEqual(["通用 false", "外观 true", "存储 false", "AI 助手 false"]);
    expect(render("appearance")).toMatch(/role="tabpanel" aria-label="外观"/);
    expect(tabs(render("storage"))).toEqual(["通用 false", "外观 false", "存储 true", "AI 助手 false"]);
    expect(render("storage")).toMatch(/role="tabpanel" aria-label="存储"/);
    expect(render("ai")).toMatch(/role="tabpanel" aria-label="AI 助手"/);
  });

  it("keeps the notebook list, language, both notifications, shortcuts and updates on General, with the footnote last", () => {
    const html = render("general", "笔记本列表");
    const language = at(html, 'id="language-heading"');
    expect(language).toBeLessThan(at(html, "笔记本列表"));
    expect(at(html, "笔记本列表")).toBeLessThan(at(html, 'id="notification-heading"'));
    expect(at(html, 'id="notification-heading"')).toBeLessThan(at(html, 'id="shortcuts-heading"'));
    expect(at(html, 'class="sfoot"')).toBeGreaterThan(at(html, 'id="shortcuts-heading"'));
    expect(html.match(/role="switch"/g)).toHaveLength(2);
    expect(html).toContain("小柴主动提示");
  });

  it("shows the two storage groups on Storage only, storage locations first", () => {
    const storage = render("storage");
    expect(at(storage, 'id="storage-heading"')).toBeLessThan(at(storage, 'id="phone-sharing-heading"'));
    expect(storage).not.toContain('id="language-heading"');
    expect(storage).not.toContain('id="notification-heading"');
    expect(storage).not.toContain('id="shortcuts-heading"');
    expect(storage).not.toContain('class="sfoot"');
    const general = render("general");
    expect(general).not.toContain('id="storage-heading"');
    expect(general).not.toContain('id="phone-sharing-heading"');
    expect(render("ai")).not.toContain('id="storage-heading"');
    expect(render("appearance")).not.toContain('id="storage-heading"');
  });

  it("shows the two looks as a radio group on Appearance only, the current one checked", () => {
    const html = render("appearance");
    expect(html).toContain('role="radiogroup"');
    expect(html.match(/role="radio"/g)).toHaveLength(2);
    expect(html).toMatch(/role="radio" aria-checked="false"[^>]*data-choice="default"/);
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*data-choice="book"/);
    expect(at(html, "默认")).toBeLessThan(at(html, "旅人手记"));
    expect(html).not.toContain('id="language-heading"');
    expect(html).not.toContain('class="sfoot"');
    for (const other of ["general", "storage", "ai"] as const) expect(render(other)).not.toContain('data-appearance-choices');
  });

  it("says Storage in English under the notebook appearance", () => {
    store.set("desktop.locale", "en");
    expect(tabs(render("storage"))).toEqual(["General false", "Appearance false", "Storage true", "AI Assistant false"]);
    expect(tabs(render("appearance"))).toEqual(["General false", "Appearance true", "Storage false", "AI Assistant false"]);
    expect(render("appearance")).toMatch(/>Default<\/b>/);
    expect(render("appearance")).toMatch(/>Notebook<\/b>/);
  });
});
