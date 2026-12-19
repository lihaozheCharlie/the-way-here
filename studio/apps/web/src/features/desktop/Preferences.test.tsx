import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Preferences } from "./Preferences";
import type { SettingsTab } from "./settings-tabs";

afterEach(() => vi.unstubAllGlobals());

const render = (tab: SettingsTab) => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } });
  vi.stubGlobal("window", { location: { search: "" }, desktop: undefined });
  return renderToStaticMarkup(<Preferences revision={0} tab={tab} onTabChange={() => undefined} />);
};
/** 页签栏里的各个页签，按显示顺序；它排在页签面板前面，面板里的语言分段不算。 */
const tabs = (html: string) => html.slice(0, html.indexOf('role="tabpanel"')).match(/role="tab"[^>]*>[^<]*<\/button>/g)!.map((item) => item.replace(/.*>([^<]*)<\/button>/, "$1"));
const at = (html: string, needle: string) => { const index = html.indexOf(needle); expect(index, `${needle} should be on the page`).toBeGreaterThan(0); return index; };

describe("preferences tabs", () => {
  it("offers the tabs in a fixed order and marks the open one", () => {
    expect(tabs(render("general"))).toEqual(["通用", "外观", "存储", "AI 助手"]);
    expect(render("storage")).toMatch(/role="tab" tabindex="0" aria-selected="true">存储<\/button>/);
    expect(render("storage")).toMatch(/role="tabpanel" aria-label="存储"/);
    expect(render("appearance")).toMatch(/role="tab" tabindex="0" aria-selected="true">外观<\/button>/);
    expect(render("appearance")).toMatch(/role="tabpanel" aria-label="外观"/);
    expect(render("ai")).toMatch(/role="tabpanel" aria-label="AI 助手"/);
  });

  it("shows the two looks as a radio group on Appearance only, the current one checked", () => {
    const html = render("appearance");
    expect(html).toContain('role="radiogroup"');
    expect(html.match(/role="radio"/g)).toHaveLength(2);
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*data-choice="default"/);
    expect(html).toMatch(/role="radio" aria-checked="false"[^>]*data-choice="book"/);
    expect(at(html, ">默认<")).toBeLessThan(at(html, ">旅人手记<"));
    for (const other of ["general", "storage", "ai"] as const) expect(render(other)).not.toContain('data-appearance-choices');
  });

  it("keeps language, notifications, shortcuts and updates on General, with the footnote last", () => {
    const html = render("general");
    const shortcuts = at(html, 'id="shortcuts-heading"');
    const footnote = at(html, 'class="preferences-footnote"');
    expect(at(html, 'id="language-heading"')).toBeLessThan(at(html, 'id="notification-heading"'));
    expect(at(html, 'id="notification-heading"')).toBeLessThan(shortcuts);
    expect(footnote).toBeGreaterThan(shortcuts);
    expect(html).toContain('role="switch"');
  });

  it("shows the two storage groups on Storage only, storage locations first", () => {
    const storage = render("storage");
    expect(at(storage, 'id="storage-heading"')).toBeLessThan(at(storage, 'id="phone-sharing-heading"'));
    expect(storage).not.toContain('id="language-heading"');
    expect(storage).not.toContain('id="notification-heading"');
    expect(storage).not.toContain('id="shortcuts-heading"');
    expect(storage).not.toContain("preferences-footnote");
    const general = render("general");
    expect(general).not.toContain('id="storage-heading"');
    expect(general).not.toContain('id="phone-sharing-heading"');
    expect(render("ai")).not.toContain('id="storage-heading"');
    expect(render("appearance")).not.toContain('id="storage-heading"');
  });

  it("shows the AI configuration on AI Assistant and nothing else", () => {
    const html = render("ai");
    expect(html).toContain('class="preferences-ai"');
    expect(html).toContain('id="ai-heading"');
    expect(html).not.toContain('id="language-heading"');
    expect(html).not.toContain("preferences-footnote");
  });
});
