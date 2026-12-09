import { renderToStaticMarkup } from "react-dom/server";
import type { ComponentProps } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WikiRun } from "@the-way-here/shared";
import { BookCompanion } from "./BookCompanion";
import { bookPageById } from "../../shared/book/registry";

const storage = new Map<string, string>();
const localStorageStub: Storage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => { storage.set(key, value); },
  removeItem: (key) => { storage.delete(key); },
  clear: () => storage.clear(),
  key: (index) => [...storage.keys()][index] ?? null,
  get length() { return storage.size; },
};

beforeEach(() => {
  storage.clear();
  vi.stubGlobal("localStorage", localStorageStub);
  vi.stubGlobal("window", { innerWidth: 1280 });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

/** 每个用例都从一张没说过话的嘴开始。 */
async function bubbles() {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(0);
  return await import("./companion-bubble");
}

const same = (key: string) => ({ key, text: key });

describe("companion bubbles", () => {
  it("waits for the book to open, then says one line per page and never repeats it", async () => {
    const store = await bubbles();
    store.offerBubble(same("cover"), false);
    expect(store.readBubble()).toBeUndefined();
    vi.advanceTimersByTime(1200);
    expect(store.readBubble()?.key).toBe("cover");
    vi.advanceTimersByTime(9000);
    expect(store.readBubble()).toBeUndefined();
    store.offerBubble(same("cover"), false);
    vi.advanceTimersByTime(20000);
    expect(store.readBubble()).toBeUndefined();
  });

  it("keeps two hints two minutes apart, unless a task just finished", async () => {
    const store = await bubbles();
    store.offerBubble(same("toc"), false);
    vi.advanceTimersByTime(1200);
    store.offerBubble(same("insight"), false);
    vi.advanceTimersByTime(9000);
    expect(store.readBubble()).toBeUndefined();
    store.offerBubble(same("insight"), false);
    expect(store.readBubble()).toBeUndefined();
    vi.advanceTimersByTime(120000);
    store.offerBubble(same("insight"), false);
    vi.advanceTimersByTime(1);
    expect(store.readBubble()?.key).toBe("insight");

    const done = { id: "r1", status: "completed" } as WikiRun;
    const finished = { key: `diary:${done.id}`, text: "日记整理好了。", eager: true };
    store.offerBubble(finished, false);
    vi.advanceTimersByTime(1);
    expect(store.readBubble()?.key).toBe("diary:r1");
    vi.advanceTimersByTime(12000);
    expect(store.readBubble()).toBeUndefined();
    expect(store.bubbleRetired("diary:r1")).toBe(true);
  });

  it("does not speak while the panel is open, the hint was turned off, or the page said not now", async () => {
    const store = await bubbles();
    store.offerBubble(same("now"), true);
    vi.advanceTimersByTime(5000);
    expect(store.readBubble()).toBeUndefined();
    store.offerBubble(same("now"), false);
    vi.advanceTimersByTime(1200);
    expect(store.readBubble()?.key).toBe("now");
  });

  it("keeps a hint on screen while the mouse rests on it", async () => {
    const store = await bubbles();
    store.offerBubble(same("toc"), false);
    vi.advanceTimersByTime(1200);
    store.setBubbleHovered(true);
    vi.advanceTimersByTime(9000);
    expect(store.readBubble()?.key).toBe("toc");
    store.setBubbleHovered(false);
    vi.advanceTimersByTime(3000);
    expect(store.readBubble()).toBeUndefined();
  });

  it("does not restart or cut short a hint that is offered again", async () => {
    const store = await bubbles();
    store.offerBubble(same("toc"), false);
    vi.advanceTimersByTime(1200);
    store.offerBubble(same("toc"), false);
    vi.advanceTimersByTime(8999);
    expect(store.readBubble()?.key).toBe("toc");
    vi.advanceTimersByTime(1);
    expect(store.readBubble()).toBeUndefined();
  });

  it("remembers a hint that was dismissed, so the page's own line can take over", async () => {
    const store = await bubbles();
    store.offerBubble(same("diary:r1"), false);
    vi.advanceTimersByTime(1200);
    store.withdrawBubble();
    expect(store.readBubble()).toBeUndefined();
    expect(store.bubbleRetired("diary:r1")).toBe(true);
  });

  it("says only what the page can really do", async () => {
    const { companionTip } = await bubbles();
    const tip = (page: string, extra: object = {}) => companionTip({ page, tab: undefined, draftLength: 0, organizing: false, t: (key) => key, ...extra });
    expect(tip("cover")).toEqual({ key: "cover", text: "翻开笔记，或者先跟我说说话。" });
    expect(tip("now")).toEqual({ key: "now", text: "不知道写什么？说给我听也行。" });
    expect(tip("now", { draftLength: 30 })).toMatchObject({ key: "now-draft", action: { id: "organize" } });
    // 整理已经在跑了，就不再劝人再整理一次。
    expect(tip("now", { draftLength: 30, organizing: true })).toMatchObject({ key: "now" });
    // 这两页自己就在讲这件事。
    expect(tip("organize")).toBeUndefined();
    expect(tip("talk")).toBeUndefined();
    expect(tip("talks")).toMatchObject({ action: { id: "ask" } });
    expect(tip("insight", { tab: "know" })).toMatchObject({ action: { id: "ask" } });
    expect(tip("ddetail", { tab: "dream" })).toMatchObject({ action: { id: "ask" } });
    expect(tip("toc")).toEqual({ key: "toc", text: "有什么想记的，或者想弄明白的，找我。" });
    // 任务有了结果，压过页面自己的那句话。
    const news = { key: "diary:r1", text: "日记整理好了。", eager: true };
    expect(tip("toc", { news })).toBe(news);
    expect(tip("cover", { news })).toBe(news);
  });
});

describe("the companion on the desk", () => {
  function markup(props: Partial<ComponentProps<typeof BookCompanion>> = {}) {
    return renderToStaticMarkup(<MemoryRouter><BookCompanion closed={false} page={bookPageById("now")} diary={{ runId: "" }} draftLength={0} panelOpen={false}
      setPanelOpen={() => {}} quiet={false} setQuiet={() => {}} triggerRef={{ current: null }} children={null} {...props} /></MemoryRouter>);
  }

  it("is a button that opens the conversation, and says whether it is open", () => {
    expect(markup()).toMatch(/<button type="button" class="cbot"[^>]*aria-label="和小柴说话"[^>]*aria-expanded="false"/);
    expect(markup({ panelOpen: true })).toMatch(/aria-expanded="true"/);
    // 「值得聊聊」的单页自带对话区：那里点小狗只是把光标送过去。
    expect(markup({ panelOpen: true, page: bookPageById("talk") })).toMatch(/aria-expanded="false"/);
    expect(markup({ diary: { runId: "r1" } })).toMatch(/<div class="pal work">/);
  });

  it("has an English name", () => {
    storage.set("desktop.locale", "en");
    expect(markup()).toMatch(/aria-label="Talk to Chai"/);
  });
});
