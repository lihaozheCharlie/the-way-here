import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StructuredCard, WikiPage, WikiPageSummary } from "@the-way-here/shared";
import type { AgentContext } from "../collaboration/model";
import { InspectorProvider, useInspector } from "../desktop/InspectorContext";
import { translate } from "../../shared/i18n";
import { apiPageHref } from "../../shared/routing";
import { GrowthHub, chapterClues } from "./GrowthHub";

const mocks = vi.hoisted(() => ({ useApi: vi.fn(), api: vi.fn() }));
vi.mock("../../shared/use-api", () => ({ useApi: mocks.useApi }));
vi.mock("../../api", async (original) => ({ ...(await original<typeof import("../../api")>()), api: mocks.api }));
// 只读弹窗自己要 dialog.show()，这里只要知道它带着哪一页被打开。
vi.mock("../knowledge/ReadOnlyPageDialog", () => ({ ReadOnlyPageDialog: ({ pageId }: { pageId: string }) => <p data-preview={pageId}>预览：{pageId.split("/").at(-1)}</p> }));

/* 仓库里没有 DOM 测试环境，也不能为测试加依赖。下面这份最小的内存文档只实现 React 挂载、提交和派发事件时会用到的几个方法，
   页面因此能真的渲染、真的被点。断言都落在渲染出来的文字、属性和路由上，不碰组件内部。 */
class MiniNode {
  nodeType = 0;
  parentNode: MiniNode | null = null;
  childNodes: MiniNode[] = [];
  get firstChild(): MiniNode | null { return this.childNodes[0] ?? null; }
  get lastChild(): MiniNode | null { return this.childNodes.at(-1) ?? null; }
  get nextSibling(): MiniNode | null { return this.parentNode?.childNodes[this.parentNode.childNodes.indexOf(this) + 1] ?? null; }
  appendChild(child: MiniNode) { child.parentNode?.removeChild(child); child.parentNode = this; this.childNodes.push(child); return child; }
  insertBefore(child: MiniNode, before: MiniNode | null) { child.parentNode?.removeChild(child); child.parentNode = this; const at = before ? this.childNodes.indexOf(before) : -1; if (at < 0) this.childNodes.push(child); else this.childNodes.splice(at, 0, child); return child; }
  removeChild(child: MiniNode) { const at = this.childNodes.indexOf(child); if (at >= 0) this.childNodes.splice(at, 1); child.parentNode = null; return child; }
  contains(node: MiniNode | null | undefined): boolean { for (let current = node; current; current = current.parentNode) if (current === this) return true; return false; }
}
class MiniText extends MiniNode {
  nodeType = 3;
  toJSON() { return this.nodeValue; }
  constructor(public nodeValue: string) { super(); }
}
class MiniComment extends MiniNode { nodeType = 8; constructor(public nodeValue: string) { super(); } }

const kebab = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

function matches(element: MiniElement, selector: string): boolean {
  const simple = /^([a-zA-Z][\w-]*)?(?::[\w-]+)?((?:\[[^\]]+\]|\.[\w-]+)*)$/.exec(selector.trim());
  if (!simple) throw new Error(`内存文档不认识选择器：${selector}`);
  const [, tag, rest = ""] = simple;
  if (tag && tag.toLowerCase() !== element.tagName) return false;
  return (rest.match(/\[[^\]]+\]|\.[\w-]+/g) ?? []).every((part) => {
    if (part.startsWith(".")) return element.classList.contains(part.slice(1));
    const [, name = "", operator, value = ""] = /^\[([\w-]+)(?:([\^$*]?=)"([^"]*)")?\]$/.exec(part)!;
    const actual = element.getAttribute(name);
    if (actual === null) return false;
    return !operator || (operator === "=" ? actual === value : actual.startsWith(value));
  });
}

function upFrom(start: MiniNode | null, test: (node: MiniElement) => boolean): MiniElement | null {
  for (let current = start; current; current = current.parentNode) if (current instanceof MiniElement && test(current)) return current;
  return null;
}
const reaches = (start: MiniNode, end: MiniNode): boolean => { for (let current: MiniNode | null = start; current; current = current.parentNode) if (current === end) return true; return false; };

class MiniElement extends MiniNode {
  nodeType = 1;
  attributes = new Map<string, string>();
  listeners: Array<{ type: string; capture: boolean; listener: (event: unknown) => void }> = [];
  style: Record<string, string> & { setProperty(name: string, value: string): void } = Object.assign(Object.create(null) as Record<string, string>, { setProperty(name: string, value: string) { (this as unknown as Record<string, string>)[name] = value; } });
  tagName: string;
  dataset: Record<string, string | undefined>;
  classList: { contains(name: string): boolean; add(name: string): void };
  constructor(tag: string, public ownerDocument: MiniDocument) {
    super();
    this.tagName = tag.toLowerCase();
    this.classList = {
      contains: (name) => this.classes().includes(name),
      add: (name) => { if (!this.classes().includes(name)) this.setAttribute("class", [...this.classes(), name].join(" ")); },
    };
    this.dataset = new Proxy({}, {
      get: (_target, key) => typeof key === "string" ? this.getAttribute(`data-${kebab(key)}`) ?? undefined : undefined,
      set: (_target, key, value) => { if (typeof key === "string") this.setAttribute(`data-${kebab(key)}`, String(value)); return true; },
    });
  }
  get nodeName() { return this.tagName; }
  get id() { return this.getAttribute("id") ?? ""; }
  get className() { return this.getAttribute("class") ?? ""; }
  set className(value: string) { this.setAttribute("class", value); }
  get href() { return this.getAttribute("href") ?? ""; }
  get isConnected(): boolean { return reaches(this, this.ownerDocument); }
  get offsetWidth() { return 318; }
  get offsetHeight() { return 160; }
  classes() { return (this.getAttribute("class") ?? "").split(/\s+/).filter(Boolean); }
  get textContent() { return this.childNodes.map((child) => (child as MiniText).nodeValue ?? "").join(""); }
  // 断言失败时打印这个节点，只打印它是什么，不走进整棵树。
  toJSON() { return `<${this.tagName}${this.getAttribute("class") ? ` .${this.classes().join(".")}` : ""}${this.getAttribute("data-insight-host") ? ` ${this.getAttribute("data-insight-host")}` : ""}>${this.textContent.slice(0, 40)}`; }
  set textContent(value: string) { this.childNodes.slice().forEach((child) => this.removeChild(child)); if (value) this.appendChild(new MiniText(value)); }
  setAttribute(name: string, value: unknown) { this.attributes.set(name, String(value)); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  removeAttribute(name: string) { this.attributes.delete(name); }
  hasAttribute(name: string) { return this.attributes.has(name); }
  addEventListener(type: string, listener: (event: unknown) => void, options?: boolean | { capture?: boolean }) { this.listeners.push({ type, capture: typeof options === "object" ? Boolean(options.capture) : Boolean(options), listener }); }
  removeEventListener(type: string, listener: (event: unknown) => void) { this.listeners = this.listeners.filter((item) => !(item.type === type && item.listener === listener)); }
  matches(selector: string): boolean { return selector === ":focus-visible" ? this.ownerDocument.focusVisible : matches(this, selector); }
  closest(selector: string): MiniElement | null { return upFrom(this, (node) => matches(node, selector)); }
  querySelectorAll(selector: string): MiniElement[] { return this.findAll((node) => matches(node, selector)); }
  querySelector(selector: string): MiniElement | null { return this.querySelectorAll(selector)[0] ?? null; }
  findAll(test: (node: MiniElement) => boolean): MiniElement[] {
    const found: MiniElement[] = [];
    const visit = (node: MiniNode) => { for (const child of node.childNodes) if (child instanceof MiniElement) { if (test(child)) found.push(child); visit(child); } };
    visit(this);
    return found;
  }
  getBoundingClientRect() { return { top: 100, left: 100, right: 260, bottom: 130, width: 160, height: 30 }; }
  scrolled: unknown[] = [];
  scrollIntoView(options: unknown) { this.scrolled.push(options); }
  focus() { this.ownerDocument.activeElement = this; }
}
class MiniDocument extends MiniNode {
  nodeType = 9;
  // 浏览器只在焦点来自键盘时让 :focus-visible 成立，这里由测试说了算。
  focusVisible = false;
  body = new MiniElement("body", this);
  documentElement = { dataset: {} as Record<string, string>, lang: "" };
  activeElement: MiniNode = this.body;
  createElement(tag: string) { return new MiniElement(tag, this); }
  createElementNS(_namespace: string, tag: string) { return new MiniElement(tag, this); }
  createTextNode(value: string) { return new MiniText(value); }
  createComment(value: string) { return new MiniComment(value); }
  addEventListener() { /* 文档层只接 selectionchange，这里用不到 */ }
  removeEventListener() { /* 同上 */ }
  querySelectorAll(selector: string) { return this.body.querySelectorAll(selector); }
}

type Event_ = { type: string; target: MiniElement; button: number; defaultPrevented: boolean; stopped: boolean; preventDefault(): void; stopPropagation(): void };

function install() {
  const document = new MiniDocument();
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const window = {
    document, HTMLIFrameElement: class {}, HTMLInputElement: class {}, HTMLTextAreaElement: class {}, event: undefined,
    innerWidth: 1380, innerHeight: 805, location: { href: "http://localhost/insights", origin: "http://localhost", pathname: "/insights", search: "" },
    addEventListener: (type: string, listener: (event: unknown) => void) => { listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)); },
    removeEventListener: (type: string, listener: (event: unknown) => void) => { listeners.get(type)?.delete(listener); },
    dispatchEvent: (event: { type: string }) => { for (const listener of [...listeners.get(event.type) ?? []]) listener(event); return true; },
  };
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("navigator", { userAgent: "node" });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // 捕获监听先于冒泡监听，和在根节点上真实派发一样；捕获里叫停了就不再冒泡。
  const fire = (target: MiniElement, type: string, init: Record<string, unknown> = {}) => {
    const event: Event_ = { type, target, button: 0, defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...init };
    for (const item of [...document.body.listeners]) if (item.type === type && item.capture) item.listener(event);
    if (!event.stopped) for (const item of [...document.body.listeners]) if (item.type === type && !item.capture) item.listener(event);
    return event;
  };
  const focus = (target: MiniElement, keyboard: boolean) => {
    document.focusVisible = keyboard;
    const previous = document.activeElement;
    if (previous instanceof MiniElement) fire(previous, "focusout", { relatedTarget: target });
    target.focus();
    fire(target, "focusin", { relatedTarget: previous });
  };
  const scroll = () => { for (const listener of [...listeners.get("scroll") ?? []]) listener({ type: "scroll" }); };
  return {
    document, fire, focus, scroll,
    key: (key: string) => { const event = { key, isComposing: false, defaultPrevented: false, repeat: false, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() }; for (const listener of [...listeners.get("keydown") ?? []]) listener(event); return event; },
    on: (type: string) => { const seen: unknown[] = []; const listener = (event: unknown) => { seen.push(event); }; listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)); return seen; },
  };
}

const href = (id: string) => `/page/${id.split("/").map(encodeURIComponent).join("/")}`;
const ids = { early: "wiki/01 主线/早年的线", late: "wiki/01 主线/后来的线", cycle: "wiki/04 循环/被牵到的循环", looseCycle: "wiki/04 循环/没人牵的循环", system: "wiki/06 系统/落在这里的系统", model: "wiki/09 模型/没人牵的模型", stage: "wiki/02 阶段/某个阶段" };
const summary = (id: string, start: string, end: string): WikiPageSummary => ({ id, relativePath: `${id}.md`, title: id.split("/").at(-1)!, category: "personal-lines", aliases: [], tags: [], locations: [], sources: [], excerpt: "", modifiedAt: "2026-01-01T00:00:00.000Z", start, end, isSource: false });
const card = (id: string, title: string, sections: Array<[string, string]>): StructuredCard => ({ id, title, excerpt: `${title}的摘要`, sections: sections.map(([heading, body]) => ({ heading, body })) });
const lines = [
  card(ids.early, "早年的线", [
    ["核心判断", `先把事做完。看看 [一个阶段](${href(ids.stage)}) 和 [被牵到的循环](${href(ids.cycle)})。`],
    ["操作规则", "- 先问清楚\n- 再动手"],
    ["关键证据", `[一段记录](${href("sources/日记/2003.04.05")})`],
  ]),
  card(ids.late, "后来的线", [["核心判断", "慢慢来。"], ["关联页面", `[落在这里的系统](${href(ids.system)})`]]),
];
const cycles = [
  card(ids.cycle, "被牵到的循环", [["循环定义", "一被评价就急着证明。"], ["触发", "- 被评价"], ["中断点", "先停十分钟。"]]),
  card(ids.looseCycle, "没人牵的循环", [["循环定义", "立了志又放下。"], ["触发", "- 定下大目标"], ["中断点", "把目标缩小。"]]),
];
const systems = [card(ids.system, "落在这里的系统", [["当前定义", "注意力是有限的。"]])];
const models = [{ ...card(ids.model, "没人牵的模型", [["模型定义", "先看证据。"]]), pageId: ids.model } as StructuredCard];
const pages = [summary(ids.early, "2001-02-03", "2010-05-06"), summary(ids.late, "2011-07-08", "2020-09-01"), summary(ids.cycle, "2005-03-04", "2006-03-04"), summary(ids.looseCycle, "2005-03-04", "2005-03-04"), summary(ids.system, "", ""), summary(ids.model, "", "")];
const overview = { ...summary("wiki/09 模型/模型总览", "", ""), markdown: "", renderedMarkdown: "", properties: {}, sections: [], outgoingLinks: [], incomingLinks: [] } as WikiPage;
const data: Record<string, unknown> = {
  "/api/views/cards/personal-lines": lines, "/api/views/cards/cycles": cycles, "/api/views/cards/systems": systems, "/api/views/cards/mental-models": models,
  "/api/views/mental-models": { page: overview, sections: [] }, "/api/pages?sources=false": pages,
};
const state: Record<string, { loading?: boolean; error?: string }> = {};

let dom: ReturnType<typeof install>;
let root: ReturnType<typeof createRoot>;
// 渲染里不能改外面的变量：路由和助手上下文等提交之后再记进这个对象，供断言读取。
const spy: { seen?: { path: string; search: string; state?: unknown }; agent?: AgentContext } = {};
function Spy() {
  const location = useLocation();
  const context = useInspector()?.context;
  useEffect(() => { spy.agent = context; spy.seen = { path: location.pathname, search: location.search, state: location.state }; }, [context, location.pathname, location.search, location.state]);
  return null;
}
const mount = (revision = 0) => act(async () => { root.render(<MemoryRouter initialEntries={["/insights"]}><InspectorProvider><GrowthHub revision={revision} /><Spy /></InspectorProvider></MemoryRouter>); });
const text = (node: MiniNode | null | undefined): string => node instanceof MiniText ? node.nodeValue : node?.childNodes.map((child) => text(child)).join("") ?? "";
const buttons = (scope: MiniElement = dom.document.body) => scope.findAll((node) => node.tagName === "button");
const button = (label: string, scope?: MiniElement) => buttons(scope).find((node) => text(node) === label);
const links = (scope: MiniElement = dom.document.body) => scope.findAll((node) => node.tagName === "a");
const chapters = () => dom.document.body.findAll((node) => node.classList.contains("insights-chapter"));
const readings = () => dom.document.body.findAll((node) => node.classList.contains("insights-read"));
const readingTitle = () => text(readings()[0]?.querySelectorAll(".insights-read-title")[0]);
const click = async (target: MiniElement | undefined) => { if (!target) throw new Error("要点的元素不在页面上"); await act(async () => { dom.fire(target, "click"); }); };
const hover = async (target: MiniElement | undefined) => { if (!target) throw new Error("要指的元素不在页面上"); await act(async () => { dom.fire(target, "pointerover", { relatedTarget: target.parentNode }); }); };
const escape = async () => { await act(async () => { dom.key("Escape"); }); };
const isFocused = (label: string, scope: MiniElement) => dom.document.activeElement === button(label, scope);
const openThread = async (title: string) => { const chapter = chapters().find((node) => text(node).includes(title))!; await click(button("读这条主线", chapter)); };

beforeEach(() => {
  dom = install();
  for (const key of Object.keys(state)) delete state[key];
  data["/api/views/cards/personal-lines"] = lines;
  data["/api/views/cards/cycles"] = cycles;
  data["/api/views/cards/mental-models"] = models;
  data["/api/views/mental-models"] = { page: overview, sections: [] };
  mocks.useApi.mockReset();
  mocks.api.mockReset();
  mocks.useApi.mockImplementation((url: string) => ({ data: state[url]?.error ? undefined : data[url], loading: Boolean(state[url]?.loading), error: state[url]?.error }));
  spy.seen = undefined;
  spy.agent = undefined;
  root = createRoot(dom.document.body as unknown as HTMLElement);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  vi.unstubAllGlobals();
});

describe("the insight scroll", () => {
  it("puts every judgment on the page, each loop, system and model under the thread that reaches it", async () => {
    await mount();
    const page = text(dom.document.body);
    for (const title of ["早年的线", "后来的线", "被牵到的循环", "落在这里的系统", "没人牵的循环", "没人牵的模型"]) expect(page, title).toContain(title);
    expect(page).not.toContain("查看全部");
    expect(chapters()).toHaveLength(2);
    const first = chapters()[0]!, second = chapters()[1]!;
    expect(text(first)).toContain("早年的线");
    expect(text(first.querySelectorAll(".insights-sat-card")[0])).toContain("被牵到的循环");
    expect(text(second.querySelectorAll(".insights-chip")[0])).toBe("落在这里的系统");
    expect(text(dom.document.body.findAll((node) => node.classList.contains("insights-chip")).find((node) => text(node) === "落在这里的系统")!)).toBe("落在这里的系统");
    expect(text(dom.document.body.findAll((node) => node.classList.contains("insights-leftover"))[0])).toContain("2 条");
    expect(readings()).toHaveLength(0);
  });

  it("reads a thread inside its own chapter and stays on the page", async () => {
    await mount();
    const chapter = chapters()[0]!;
    await click(button("读这条主线", chapter));
    expect(spy.seen).toMatchObject({ path: "/insights", search: "" });
    expect(readings()).toHaveLength(1);
    expect(chapter.contains(readings()[0]!)).toBe(true);
    expect(readingTitle()).toBe("早年的线");
    expect(button("读这条主线", chapter)).toBeUndefined();
    expect(button("读这条主线", chapters()[1]!)).toBeTruthy();
    expect(button("早年的线", chapter)?.getAttribute("aria-expanded")).toBe("true");
    expect(chapter.scrolled.length).toBeGreaterThan(0);
    expect(dom.document.activeElement).toBe(readings()[0]!.querySelectorAll(".insights-read-title")[0]);
  });

  it("follows a clue under the reading to another judgment, in the same chapter, and shows the way there", async () => {
    await mount();
    await openThread("早年的线");
    await click(button("被牵到的循环"));
    const chapter = chapters()[0]!;
    expect(spy.seen?.path).toBe("/insights");
    expect(readings()).toHaveLength(1);
    expect(chapter.contains(readings()[0]!)).toBe(true);
    expect(readingTitle()).toBe("被牵到的循环");
    const trail = chapter.querySelectorAll(".insights-trail")[0]!;
    expect(trail.querySelectorAll(".insights-crumbs")[0]!.querySelectorAll("span").map(text)).toEqual(["早年的线", "被牵到的循环"]);
    expect(text(trail)).toContain("收起");
    expect(text(readings()[0])).toContain("先停十分钟");
  });

  it("reads a link inside the prose in place when it points at a judgment", async () => {
    await mount();
    await openThread("早年的线");
    const judgment = links(readings()[0]!).find((node) => text(node) === "被牵到的循环")!;
    await hover(judgment);
    expect(text(dom.document.body.querySelectorAll(".insights-peek")[0])).toContain("一被评价就急着证明。");
    await click(judgment);
    expect(spy.seen?.path).toBe("/insights");
    expect(readingTitle()).toBe("被牵到的循环");
  });

  it("leaves a modified click on a prose link alone, for the browser to open it its own way", async () => {
    await mount();
    await openThread("早年的线");
    const judgment = links(readings()[0]!).find((node) => text(node) === "被牵到的循环")!;
    const event = await act(async () => dom.fire(judgment, "click", { metaKey: true }));
    expect(event.defaultPrevented).toBe(false);
    expect(readingTitle()).toBe("早年的线");
    await act(async () => dom.fire(links(readings()[0]!).find((node) => text(node) === "一个阶段")!, "click", { ctrlKey: true }));
    expect(dom.document.body.findAll((node) => node.hasAttribute("data-preview"))).toHaveLength(0);
  });

  it("lists every source a judgment points at", async () => {
    data["/api/views/cards/personal-lines"] = [card(ids.early, "早年的线", [
      ["核心判断", "先把事做完。"],
      ["关键证据", Array.from({ length: 45 }, (_, at) => `[记录${at}](${href(`sources/记录/第${at}篇`)})`).join(" ")],
    ])];
    try {
      await mount();
      await openThread("早年的线");
      expect(readings()[0]!.querySelectorAll(".insights-source")).toHaveLength(45);
      expect(text(readings()[0]!.querySelectorAll(".insights-fold")[0])).toContain("45 条来源");
    } finally {
      data["/api/views/cards/personal-lines"] = lines;
    }
  });

  it("returns to the thread it paged to, not the one it started in", async () => {
    await mount();
    await openThread("早年的线");
    await click(button("下一条个人主线 ›"));
    expect(readingTitle()).toBe("后来的线");
    // 打开第一章时它滚动过一次是应当的；收起这一下只能落在翻到的那一章。
    const scrolled = chapters().map((chapter) => chapter.scrolled.length);
    await click(button("‹ 收起"));
    expect(readings()).toHaveLength(0);
    expect(isFocused("读这条主线", chapters()[1]!)).toBe(true);
    expect(chapters()[1]!.scrolled.length).toBe(scrolled[1]! + 1);
    expect(chapters()[0]!.scrolled.length).toBe(scrolled[0]);
  });

  it("keeps the reading through a refresh, and lets go of it when what it was read in is gone", async () => {
    await mount();
    await openThread("早年的线");
    await click(button("被牵到的循环"));
    expect(readingTitle()).toBe("被牵到的循环");
    data["/api/views/cards/personal-lines"] = [card(ids.early, "早年的线", [["核心判断", "刷新后的结论。"], ["关联页面", `[被牵到的循环](${href(ids.cycle)}) · [落在这里的系统](${href(ids.system)})`]]), lines[1]!];
    await mount();
    expect(readingTitle()).toBe("被牵到的循环");
    expect(text(chapters()[0]!.querySelectorAll(".insights-crumbs")[0]!)).toContain("早年的线");
    // 刷新后这个循环没了：读着的这一条跟着消失，Esc 不被白白吃掉，助手也不再以为还在读它。
    data["/api/views/cards/cycles"] = cycles.slice(1);
    // 浏览器在聚焦着的元素被卸载时把焦点放回页面本身。
    dom.document.activeElement = dom.document.body;
    await mount();
    expect(readings()).toHaveLength(0);
    expect(isFocused("读这条主线", chapters()[0]!)).toBe(true);
    let event: { preventDefault: ReturnType<typeof vi.fn> } | undefined;
    await act(async () => { event = dom.key("Escape"); });
    expect(event!.preventDefault).not.toHaveBeenCalled();
    expect(spy.agent).toMatchObject({ scope: "理解自己", defaultMode: "read" });
    // 接着在原来那一章点别的线索：收起时焦点回到这一枚线索上。
    await click(button("落在这里的系统", chapters()[0]!));
    expect(readingTitle()).toBe("落在这里的系统");
    await click(button("‹ 收起"));
    expect(isFocused("落在这里的系统", chapters()[0]!)).toBe(true);
    data["/api/views/cards/personal-lines"] = lines;
    data["/api/views/cards/cycles"] = cycles;
  });

  it("shows the peek for a clue that got focus from the keyboard, not for one that got focus from a click", async () => {
    await mount();
    const chip = button("落在这里的系统", chapters()[1]!)!;
    await act(async () => { dom.focus(chip, false); });
    expect(dom.document.body.querySelectorAll(".insights-peek")).toHaveLength(0);
    await act(async () => { dom.focus(chip, true); });
    const peek = dom.document.body.querySelectorAll(".insights-peek");
    expect(peek).toHaveLength(1);
    // 读屏软件靠这个属性把预览卡念给聚焦着的那条线索；卡收起来了，关联也要跟着撤掉。
    expect(chip.getAttribute("aria-describedby")).toBe(peek[0]!.getAttribute("id"));
    await act(async () => { dom.scroll(); });
    expect(dom.document.body.querySelectorAll(".insights-peek")).toHaveLength(0);
    expect(chip.hasAttribute("aria-describedby")).toBe(false);
  });

  it("puts the peek under a clue that spans the row and leaves no room on either side, above it when there is no room below", async () => {
    await mount();
    const sat = chapters()[0]!.querySelectorAll(".insights-sat-card")[0]!;
    const around = (top: number) => { sat.getBoundingClientRect = () => ({ top, left: 260, right: 1084, bottom: top + 48, width: 824, height: 48 }); };
    const peek = () => dom.document.body.querySelectorAll(".insights-peek")[0]!;
    around(300);
    await hover(sat);
    expect([peek().style.left, peek().style.top]).toEqual(["260px", "356px"]);
    await act(async () => { dom.fire(sat, "pointerout", { relatedTarget: chapters()[0]! }); });
    expect(dom.document.body.querySelectorAll(".insights-peek")).toHaveLength(0);
    around(700);
    await hover(sat);
    expect([peek().style.left, peek().style.top]).toEqual(["260px", "532px"]);
  });

  it("keeps the verdict out of the tab order, since the title and the read button already open it", async () => {
    await mount();
    for (const chapter of chapters()) {
      expect(chapter.querySelectorAll('[data-insight-open="verdict"]')[0]!.getAttribute("tabindex")).toBe("-1");
      expect(chapter.querySelectorAll('[data-insight-open="title"]')[0]!.getAttribute("tabindex")).not.toBe("-1");
      expect(button("读这条主线", chapter)!.getAttribute("tabindex")).not.toBe("-1");
    }
  });

  it("opens a link that points at another page in the read-only dialog without leaving", async () => {
    await mount();
    await openThread("早年的线");
    await click(links(readings()[0]!).find((node) => text(node) === "一个阶段"));
    expect(spy.seen?.path).toBe("/insights");
    expect(readings()).toHaveLength(1);
    expect(dom.document.body.findAll((node) => node.getAttribute("data-preview") === ids.stage)).toHaveLength(1);
  });

  it("opens an evidence source in the same read-only dialog", async () => {
    await mount();
    await openThread("早年的线");
    const sources = readings()[0]!.querySelectorAll(".insights-source");
    expect(sources.map(text)).toEqual(["一个阶段", "2003.04.05一段记录"]);
    const source = sources[1]!;
    await click(source);
    expect(spy.seen?.path).toBe("/insights");
    expect(dom.document.body.findAll((node) => node.getAttribute("data-preview") === "sources/日记/2003.04.05")).toHaveLength(1);
  });

  it("links a model that shares one overview page with other models to its part of that page, which has no way back", async () => {
    data["/api/views/cards/mental-models"] = [];
    data["/api/views/mental-models"] = { page: overview, sections: [{ level: 2, heading: "一、认真核对", body: "证据先行。" }, { level: 2, heading: "二、大胆尝试", body: "代价要看清。" }] };
    await mount();
    const shared = dom.document.body.findAll((node) => node.classList.contains("insights-leftover-card")).find((node) => text(node).includes("认真核对"))!;
    await click(button("读这一条 ›", shared));
    expect(readingTitle()).toBe("认真核对");
    await click(links(readings()[0]!).find((node) => text(node).includes("打开完整原文"))!);
    expect(spy.seen).toMatchObject({ path: "/mental-models", search: `?model=${encodeURIComponent("一、认真核对")}` });
    expect(spy.seen?.state).toBeNull();
  });

  it("keeps the scroll, and what is being read in it, through a refresh while whole pages are still being fetched", async () => {
    // 没有小节的页要另外取整页：取整页的请求由这里的假接口来答。
    data["/api/views/cards/mental-models"] = [{ ...card(ids.model, "没人牵的模型", []), excerpt: "先看证据。" }];
    const whole: Record<string, WikiPage> = { [apiPageHref(ids.model)]: { ...overview, id: ids.model, relativePath: `${ids.model}.md`, markdown: "", renderedMarkdown: "# 没人牵的模型\n\n先看证据，再下结论。" } };
    mocks.api.mockImplementation((url: string) => Promise.resolve(whole[url]));
    const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    await mount();
    await settle();
    const leftover = () => dom.document.body.findAll((node) => node.classList.contains("insights-leftover-card"));
    await click(button("读这一条 ›", leftover().find((node) => text(node).includes("没人牵的模型"))!));
    expect(text(readings()[0]!)).toContain("先看证据，再下结论");
    const chapter = chapters()[0]!;
    // 刷新换了版本号，还多出一个要单独取整页的循环：页面不退回加载态，读着的内容原样留着。
    data["/api/views/cards/cycles"] = [...cycles, card("wiki/04 循环/没分小节的循环", "没分小节的循环", [])];
    await mount(1);
    expect(text(dom.document.body)).not.toContain("正在把经历整理成可用的理解路径");
    expect(chapters()[0]).toBe(chapter);
    expect(readingTitle()).toBe("没人牵的模型");
    await settle();
    await click(button("‹ 收起"));
    expect(leftover().map((node) => text(node).includes("没分小节的循环"))).toContain(true);
  });

  it("collapses back to the chapter summary and returns focus to the button that opened it", async () => {
    await mount();
    await click(button("读这条主线", chapters()[0]!));
    await click(button("‹ 收起"));
    expect(readings()).toHaveLength(0);
    const chapter = chapters()[0]!;
    expect(text(chapter)).toContain("先把事做完");
    expect(chapter.scrolled.length).toBeGreaterThan(0);
    expect(dom.document.activeElement).toBe(button("读这条主线", chapter));
  });

  it("lets Escape close the reading, after it has closed a preview that is showing", async () => {
    await mount();
    await openThread("早年的线");
    const clue = button("被牵到的循环");
    await hover(clue);
    expect(text(dom.document.body.findAll((node) => node.classList.contains("insights-peek"))[0])).toContain("一被评价就急着证明");
    await escape();
    expect(dom.document.body.findAll((node) => node.classList.contains("insights-peek"))).toHaveLength(0);
    expect(readings()).toHaveLength(1);
    await escape();
    expect(readings()).toHaveLength(0);
    expect(dom.document.activeElement).toBe(button("读这条主线", chapters()[0]!));
  });

  it("keeps one reading open at a time, and reads a clue in the chapter or card it was clicked in", async () => {
    await mount();
    await openThread("早年的线");
    await click(button("读这条主线", chapters()[1]!));
    expect(readings()).toHaveLength(1);
    expect(chapters()[1]!.contains(readings()[0]!)).toBe(true);
    expect(readingTitle()).toBe("后来的线");
    await click(chapters()[0]!.querySelectorAll(".insights-sat-card")[0]);
    expect(readings()).toHaveLength(1);
    expect(readingTitle()).toBe("被牵到的循环");
    expect(chapters()[0]!.contains(readings()[0]!)).toBe(true);
    await click(button("读这一条 ›", dom.document.body.findAll((node) => node.classList.contains("insights-leftover-card")).find((node) => text(node).includes("没人牵的循环"))!));
    expect(readings()).toHaveLength(1);
    expect(readingTitle()).toBe("没人牵的循环");
    expect(dom.document.body.findAll((node) => node.classList.contains("insights-leftover-card") && node.classList.contains("is-open"))).toHaveLength(1);
    await click(button("‹ 收起"));
    expect(dom.document.activeElement).toBe(button("读这一条 ›"));
  });

  it("steps to the neighbor of the same kind, and moves to the next thread's chapter when that is a thread", async () => {
    await mount();
    await openThread("早年的线");
    await click(button("下一条个人主线 ›"));
    expect(readingTitle()).toBe("后来的线");
    expect(chapters()[1]!.contains(readings()[0]!)).toBe(true);
    await click(button("‹ 上一条个人主线"));
    expect(chapters()[0]!.contains(readings()[0]!)).toBe(true);
    await click(button("被牵到的循环"));
    expect(button("‹ 上一条反复循环")?.hasAttribute("disabled")).toBe(true);
    await click(button("下一条反复循环 ›"));
    expect(readingTitle()).toBe("没人牵的循环");
    expect(chapters()[0]!.contains(readings()[0]!)).toBe(true);
    expect(chapters()[0]!.querySelectorAll(".insights-crumbs")[0]!.querySelectorAll("span").map(text)).toEqual(["早年的线", "没人牵的循环"]);
  });

  it("reads a leftover judgment inside its own card", async () => {
    await mount();
    const card_ = dom.document.body.findAll((node) => node.classList.contains("insights-leftover-card")).find((node) => text(node).includes("没人牵的循环"))!;
    await click(button("读这一条 ›", card_));
    expect(card_.contains(readings()[0]!)).toBe(true);
    expect(readingTitle()).toBe("没人牵的循环");
    expect(text(card_.querySelectorAll(".insights-trail")[0]!)).not.toContain("›");
  });

  it("leaves the page only through the full-page link, which goes to the page itself and carries the way back", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) });
    await mount();
    await openThread("早年的线");
    const fullPage = () => links(readings()[0]!).find((node) => text(node).includes("打开完整原文"))!;
    expect(fullPage().getAttribute("href")).toBe(href(ids.early));
    expect(spy.seen?.path).toBe("/insights");
    await click(button("被牵到的循环"));
    expect(fullPage().getAttribute("href")).toBe(href(ids.cycle));
    await click(fullPage());
    expect(spy.seen).toEqual({ path: href(ids.cycle), search: "", state: { returnTo: "/insights", returnLabel: "返回理解自己" } });
    expect(JSON.parse(store.get("twh:insights-reading")!)).toEqual({ id: ids.cycle, host: ids.early });
  });

  it("picks the reading back up in its own chapter after returning from the full page, once", async () => {
    const removeItem = vi.fn();
    vi.stubGlobal("sessionStorage", { getItem: () => JSON.stringify({ id: ids.cycle, host: ids.early }), setItem: vi.fn(), removeItem });
    await mount();
    expect(removeItem).toHaveBeenCalledWith("twh:insights-reading");
    expect(readings()).toHaveLength(1);
    expect(readingTitle()).toBe("被牵到的循环");
    expect(chapters()[0]!.contains(readings()[0]!)).toBe(true);
    expect(text(chapters()[0]!.querySelectorAll(".insights-crumbs")[0]!)).toContain("早年的线");
    await escape();
    expect(readings()).toHaveLength(0);
    expect(dom.document.activeElement).toBe(button("读这条主线", chapters()[0]!));
  });

  it("opens at the top when nothing was left for it to pick up", async () => {
    vi.stubGlobal("sessionStorage", { getItem: () => JSON.stringify({ id: ids.cycle }), setItem: vi.fn(), removeItem: vi.fn() });
    await mount();
    expect(readings()).toHaveLength(0);
  });

  it("hands the assistant the judgment being read, and the page as a whole otherwise", async () => {
    await mount();
    expect(spy.agent).toMatchObject({ scope: "理解自己", defaultMode: "read" });
    await openThread("早年的线");
    expect(spy.agent).toMatchObject({ scope: "理解自己 · 个人主线", title: "早年的线", pageId: ids.early, summary: "先把事做完。看看 一个阶段 和 被牵到的循环。", defaultMode: "write" });
    expect(spy.agent?.suggestions?.join("\n")).toContain("“早年的线”");
    await click(button("被牵到的循环"));
    expect(spy.agent).toMatchObject({ title: "被牵到的循环", pageId: ids.cycle, defaultMode: "write" });
    expect(spy.agent?.suggestions?.join("\n")).toContain("“被牵到的循环”");
    await click(button("‹ 收起"));
    expect(spy.agent).toMatchObject({ scope: "理解自己", defaultMode: "read" });
  });

  it("starts a correction about the judgment being read", async () => {
    const opened = dom.on("open-context-agent");
    await mount();
    await openThread("早年的线");
    await click(button("不像我？说出来"));
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ detail: { prompt: expect.stringContaining("早年的线"), mode: "write" } });
  });

  it("waits for the cards and the page index, says which source failed, and shows the empty state", async () => {
    state["/api/pages?sources=false"] = { loading: true };
    await mount();
    expect(text(dom.document.body)).toContain("正在把经历整理成可用的理解路径");
    delete state["/api/pages?sources=false"];
    state["/api/views/cards/cycles"] = { error: "读取失败" };
    await mount();
    expect(text(dom.document.body)).toContain("反复循环：读取失败");
    delete state["/api/views/cards/cycles"];
    data["/api/views/cards/personal-lines"] = [];
    await mount();
    expect(text(dom.document.body)).toContain("还没有形成个人主线。");
    expect(text(dom.document.body)).toContain("没人牵的循环");
    data["/api/views/cards/personal-lines"] = lines;
  });

  it("has English for the labels it looks up by table", () => {
    for (const [, label] of chapterClues) expect(translate("en", label), label).not.toBe(label);
  });
});
