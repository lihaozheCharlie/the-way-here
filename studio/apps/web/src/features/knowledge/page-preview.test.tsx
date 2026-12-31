import { act, useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WikiPage, WikiPageSummary } from "@the-way-here/shared";
import { installMiniDom, MiniElement, MiniText, type MiniNode } from "../../test-support/mini-dom";
import { pageDestination, pageHref, PageLink, previewPageIdFromHref } from "../../shared/routing";
import { isPlainPrimaryClick } from "../../shared/page-preview";
import { InlineDetail } from "../../shared/InlineDetail";
import { PagePreviewProvider } from "./PagePreviewProvider";
import { SourceKnowledgeConnections } from "../sources/Sources";
import { BookReadPage } from "./BookReadPage";

const mocks = vi.hoisted(() => ({ useApi: vi.fn() }));
vi.mock("../../shared/use-api", () => ({ useApi: mocks.useApi }));

const ids = {
  letter: "letters/2024-03-近况回信",
  event: "wiki/事件/离开南岛",
  place: "wiki/地点/杭州",
  system: "wiki/系统/晨跑",
  person: "wiki/人物/阿棠",
  source: "sources/2024-03-12",
};

function summary(id: string, title: string, category: WikiPageSummary["category"]): WikiPageSummary {
  return { id, title, relativePath: `${id}.md`, category, aliases: [], tags: [], locations: [], sources: [], excerpt: `${title}的摘要`, modifiedAt: "2026-01-01T00:00:00Z", isSource: category === "sources" };
}

const summaries = {
  letter: summary(ids.letter, "三月的近况回信", "letters"),
  event: summary(ids.event, "离开南岛", "events"),
  place: summary(ids.place, "杭州：西溪", "entities"),
  system: summary(ids.system, "晨跑", "systems"),
  person: summary(ids.person, "阿棠", "entities"),
  source: summary(ids.source, "搬到杭州的第一周", "sources"),
};

function fullPage(item: WikiPageSummary, markdown: string, extra: Partial<WikiPage> = {}): WikiPage {
  return {
    ...item, markdown, renderedMarkdown: markdown, properties: {}, sections: [], outgoingLinks: [], incomingLinks: [], relatedPages: [],
    ...extra,
  } as WikiPage;
}

const pages: Record<string, WikiPage> = {
  [ids.letter]: fullPage(summaries.letter, `三月搬到杭州，常去西溪散步。[离开南岛](${pageHref(ids.event)})是第一站。`),
  [ids.event]: fullPage(summaries.event, `离开南岛后去了[杭州](${pageHref(ids.place)})。`),
  [ids.place]: fullPage(summaries.place, "西溪湿地附近。"),
  [ids.system]: fullPage(summaries.system, "每天晨跑五公里。"),
  [ids.person]: fullPage(summaries.person, "每周日通电话。"),
  [ids.source]: fullPage(summaries.source, "周一到的杭州。", { isSource: true }),
};

let dom: ReturnType<typeof installMiniDom>;
let root: ReturnType<typeof createRoot>;
let store: Map<string, string>;
let locationSeen: { pathname: string; search: string; state: unknown } | undefined;

const text = (node: MiniNode | null | undefined): string => node instanceof MiniText ? node.nodeValue : node?.childNodes.map((child) => text(child)).join("") ?? "";
const findAll = (predicate: (node: MiniElement) => boolean) => dom.document.body.findAll(predicate);
const byClass = (name: string) => findAll((node) => node.classList.contains(name));
const dialogs = () => findAll((node) => node.tagName === "dialog" && node.getAttribute("open") !== null);
const overlays = () => findAll((node) => node.getAttribute("role") === "dialog" && node.classList.contains("ovl"));

function Spy() {
  const location = useLocation();
  useEffect(() => { locationSeen = { pathname: location.pathname, search: location.search, state: location.state }; }, [location]);
  return null;
}

async function click(target: MiniElement | undefined) {
  if (!target) throw new Error("要点的元素不在页面上");
  let fired!: { defaultPrevented: boolean };
  await act(async () => { fired = dom.fire(target, "click"); });
  return fired;
}

async function pressEscape() {
  await act(async () => { dom.key("Escape"); });
}

function mount(element: ReactNode, entry = "/sources?file=sources/2024-03-12") {
  root = createRoot(dom.document.body as unknown as HTMLElement);
  return act(async () => {
    root.render(<MemoryRouter initialEntries={[entry]}><Spy />{element}</MemoryRouter>);
  });
}

beforeEach(() => {
  dom = installMiniDom();
  store = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("MutationObserver", class { observe() {} disconnect() {} takeRecords() { return []; } });
  locationSeen = undefined;
  mocks.useApi.mockReset();
  mocks.useApi.mockImplementation((url: string) => {
    if (!url) return { data: undefined, loading: false };
    if (url.startsWith("/api/pages?")) return { data: [], loading: false };
    if (url.startsWith("/api/pages/")) {
      const id = decodeURIComponent(url.slice("/api/pages/".length));
      const page = pages[id];
      return page ? { data: page, loading: false } : { data: undefined, loading: false, error: "找不到页面" };
    }
    return { data: undefined, loading: false };
  });
});

afterEach(async () => {
  if (root) await act(async () => { root.unmount(); });
  vi.unstubAllGlobals();
});

describe("link preview rules", () => {
  it("resolves previewable internal hrefs and rejects external or non-page links", () => {
    expect(previewPageIdFromHref(pageHref(ids.event))).toBe(ids.event);
    expect(previewPageIdFromHref(`${pageHref(ids.event)}?from=source#某节`)).toBe(ids.event);
    expect(previewPageIdFromHref("/letters?letter=letters%2F三月")).toBe("letters/三月");
    expect(previewPageIdFromHref("/sources?file=sources%2F2024-03-12")).toBe("sources/2024-03-12");
    expect(previewPageIdFromHref("https://example.com/page/a")).toBeUndefined();
    expect(previewPageIdFromHref("//evil.example/page/a")).toBeUndefined();
    expect(previewPageIdFromHref("/knowledge")).toBeUndefined();
    expect(isPlainPrimaryClick({ defaultPrevented: false, button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBe(true);
    expect(isPlainPrimaryClick({ defaultPrevented: false, button: 0, metaKey: true, ctrlKey: false, shiftKey: false, altKey: false })).toBe(false);
    expect(isPlainPrimaryClick({ defaultPrevented: false, button: 1, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBe(false);
  });

  it("opens a letter from a link in a centered dialog without leaving the page, tracks in-dialog history and restores focus on Escape", async () => {
    await mount(<PagePreviewProvider revision={0}><PageLink page={summaries.letter}>打开三月的信</PageLink></PagePreviewProvider>);
    const trigger = findAll((node) => node.tagName === "a")[0]!;
    expect(trigger.getAttribute("href")).toBe(pageDestination(summaries.letter));
    expect(dialogs()).toHaveLength(0);

    await act(async () => { dom.focus(trigger, false); });
    const opened = await click(trigger);
    expect(opened.defaultPrevented).toBe(true);
    expect(locationSeen).toMatchObject({ pathname: "/sources", search: "?file=sources/2024-03-12" });
    expect(dialogs()).toHaveLength(1);
    expect(text(dialogs()[0])).toContain("文件预览 · 近况回信");
    expect(text(dialogs()[0])).toContain("三月搬到杭州");
    expect(dialogs()[0]!.contains(dom.document.activeElement)).toBe(true);
    expect(text(dialogs()[0])).not.toContain("‹");

    const innerLink = dialogs()[0]!.querySelectorAll("a").find((node) => text(node) === "离开南岛")!;
    await click(innerLink);
    expect(dialogs()).toHaveLength(1);
    expect(text(dialogs()[0])).toContain("文件预览 · 事件与决策");
    expect(text(dialogs()[0])).toContain("离开南岛后去了");
    expect(text(dialogs()[0])).toContain("‹");
    expect(locationSeen?.pathname).toBe("/sources");

    await click(byClass("page-preview-back")[0]);
    expect(dialogs()).toHaveLength(1);
    expect(text(dialogs()[0])).toContain("文件预览 · 近况回信");
    expect(text(dialogs()[0])).toContain("三月搬到杭州");
    expect(text(dialogs()[0])).not.toContain("‹");

    await pressEscape();
    expect(dialogs()).toHaveLength(0);
    expect(dom.document.activeElement).toBe(trigger);
  });

  it("keeps Cmd/Ctrl modified clicks for the browser and only navigates full page from the explicit button", async () => {
    await mount(<PagePreviewProvider revision={0}><PageLink page={summaries.event}>去看事件</PageLink></PagePreviewProvider>);
    const trigger = findAll((node) => node.tagName === "a")[0]!;
    const modified = await act(async () => dom.fire(trigger, "click", { metaKey: true }));
    expect(modified.defaultPrevented).toBe(false);
    expect(dialogs()).toHaveLength(0);

    await click(trigger);
    expect(dialogs()).toHaveLength(1);
    const full = byClass("page-preview-open-full")[0]!;
    expect(full.getAttribute("href")).toBe(pageHref(ids.event));
    await click(full);
    expect(dialogs()).toHaveLength(0);
    expect(locationSeen?.pathname).toBe(pageHref(ids.event));
    expect((locationSeen?.state as { returnTo?: string; returnLabel?: string } | null)).toMatchObject({ returnTo: "/sources?file=sources/2024-03-12", returnLabel: "返回生活记录" });
  });

  it("opens linked letters from Sources in a dialog instead of switching to the letters module", async () => {
    await mount(<PagePreviewProvider revision={0}><PageLink className="source-letter-feature" page={summaries.letter}>近况回信</PageLink></PagePreviewProvider>, "/sources");
    await click(findAll((node) => node.classList.contains("source-letter-feature"))[0]);
    expect(dialogs()).toHaveLength(1);
    expect(text(dialogs()[0])).toContain("近况回信");
    expect(locationSeen?.pathname).toBe("/sources");
  });

  it("opens dialog over the person bubble, closes one layer per Escape and returns focus to the card", async () => {
    function PersonDemo() {
      const [open, setOpen] = useState(false);
      return <div>
        <button type="button" className="person-card" aria-expanded={open} onClick={() => setOpen((value) => !value)}>阿棠</button>
        {open ? <InlineDetail label="阿棠" closeLabel="收起 阿棠" onClose={() => setOpen(false)} openFullHref={pageHref(ids.person)} header={<h2>阿棠</h2>}>
          <div className="relationships-detail-links"><PageLink page={summaries.system}>系统 · 晨跑</PageLink></div>
        </InlineDetail> : null}
      </div>;
    }
    await mount(<PagePreviewProvider revision={0}><PersonDemo /></PagePreviewProvider>, "/relationships");
    const card = byClass("person-card")[0]!;
    await act(async () => { dom.focus(card, false); });
    await click(card);
    expect(byClass("relationships-person-detail")).toHaveLength(1);
    expect(byClass("page-preview-open-full")[0]!.getAttribute("href")).toBe(pageHref(ids.person));

    const pill = findAll((node) => node.tagName === "a" && text(node) === "系统 · 晨跑")[0]!;
    await click(pill);
    expect(dialogs()).toHaveLength(1);
    expect(text(dialogs()[0])).toContain("每天晨跑五公里");
    expect(byClass("relationships-person-detail")).toHaveLength(1);

    await pressEscape();
    expect(dialogs()).toHaveLength(0);
    expect(byClass("relationships-person-detail")).toHaveLength(1);

    await pressEscape();
    expect(byClass("relationships-person-detail")).toHaveLength(0);
    expect(dom.document.activeElement).toBe(card);
  });

  it("opens BookPageReader overlay in book appearance and replaces pages inside it without turning the page", async () => {
    store.set("desktop.appearance", "book");
    document.documentElement.dataset.appearance = "book";
    await mount(<PagePreviewProvider revision={0}>
      <main id="main-content"><div className="in"><div className="wr"><PageLink page={summaries.letter}>三月回信</PageLink></div></div></main>
    </PagePreviewProvider>, "/relationships");

    await click(findAll((node) => node.tagName === "a" && text(node) === "三月回信")[0]);
    expect(dialogs()).toHaveLength(0);
    expect(overlays()).toHaveLength(1);
    expect(text(overlays()[0])).toContain("三月的近况回信");
    expect(locationSeen).toMatchObject({ pathname: "/relationships" });

    const innerLink = overlays()[0]!.querySelectorAll("a").find((node) => text(node) === "离开南岛")!;
    await click(innerLink);
    expect(overlays()).toHaveLength(1);
    expect(text(overlays()[0])).toContain("离开南岛后去了");
    expect(locationSeen?.pathname).toBe("/relationships");

    const back = findAll((node) => node.tagName === "button" && text(node).includes("上一篇"))[0]!;
    await click(back);
    expect(text(overlays()[0])).toContain("三月搬到杭州");
    expect(findAll((node) => node.tagName === "button" && text(node).includes("上一篇"))).toHaveLength(0);

    await pressEscape();
    expect(overlays()).toHaveLength(0);
  });
  it("opens SourceKnowledgeConnections letters and pages in dialog without switching modules", async () => {
    const sourcePage = fullPage(summaries.source, "周一到的杭州。", { relatedPages: [summaries.letter, summaries.event] });
    await mount(<PagePreviewProvider revision={0}><SourceKnowledgeConnections page={sourcePage} /></PagePreviewProvider>, "/sources");
    await click(findAll((node) => node.classList.contains("source-letter-feature"))[0]);
    expect(dialogs()).toHaveLength(1);
    expect(text(dialogs()[0])).toContain("文件预览 · 近况回信");
    expect(locationSeen?.pathname).toBe("/sources");

    await pressEscape();
    const rows = findAll((node) => node.classList.contains("source-related-knowledge"))[0]!.querySelectorAll("a");
    await click(rows[0]);
    expect(dialogs()).toHaveLength(1);
    expect(text(dialogs()[0])).toContain("离开南岛后去了");
    expect(locationSeen?.pathname).toBe("/sources");
  });

  it("opens related page chips on a book person page in BookPageReader overlay instead of turning pages", async () => {
    store.set("desktop.appearance", "book");
    document.documentElement.dataset.appearance = "book";
    pages[ids.person] = fullPage(summaries.person, "每周日通电话。", { incomingLinks: [summaries.system] });
    await mount(<PagePreviewProvider revision={0}>
      <Routes><Route path="/page/*" element={<BookReadPage revision={0} />} /></Routes>
    </PagePreviewProvider>, `${pageHref(ids.person)}?from=people`);

    const chips = findAll((node) => node.tagName === "button" && node.classList.contains("chip") && text(node).includes("晨跑"));
    expect(chips.length).toBeGreaterThan(0);
    await click(chips[0]);
    expect(overlays()).toHaveLength(1);
    expect(text(overlays()[0])).toContain("每天晨跑五公里");
    expect(locationSeen?.pathname).toBe(pageHref(ids.person));
  });
});
