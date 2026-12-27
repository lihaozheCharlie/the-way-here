import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StructuredCard, WikiPage, WikiPageSummary } from "@the-way-here/shared";
import type { AgentContext } from "../collaboration/model";
import { InspectorProvider, useInspector } from "../desktop/InspectorContext";
import { apiPageHref } from "../../shared/routing";
import { GrowthHub } from "./GrowthHub";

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
  toJSON() { return `<${this.tagName}${this.getAttribute("class") ? ` .${this.classes().join(".")}` : ""}>${this.textContent.slice(0, 40)}</${this.tagName}>`; }
  set textContent(value: string) { this.childNodes.slice().forEach((child) => this.removeChild(child)); if (value) this.appendChild(new MiniText(value)); }
  setAttribute(name: string, value: unknown) { this.attributes.set(name, String(value)); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  hasAttribute(name: string) { return this.attributes.has(name); }
  removeAttribute(name: string) { this.attributes.delete(name); }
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
  getBoundingClientRect() { return { top: 1000, left: 100, right: 260, bottom: 1030, width: 160, height: 30 }; }
  scrolled: unknown[] = [];
  scrollIntoView(options: unknown) { this.scrolled.push(options); }
  focus() { this.ownerDocument.activeElement = this; }
}
class MiniDocument extends MiniNode {
  nodeType = 9;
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
  getElementById(id: string) { return this.body.findAll((node) => node.getAttribute("id") === id)[0] ?? null; }
}

type Event_ = { type: string; target: MiniElement; button: number; defaultPrevented: boolean; stopped: boolean; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean; preventDefault(): void; stopPropagation(): void };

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
const ids = { early: "wiki/01 主线/早年的线", late: "wiki/01 主线/后来的线", cycle: "wiki/04 循环/被牵到的循环", looseCycle: "wiki/04 循环/没人牵的循环", system: "wiki/06 系统/落在这里的系统", looseSystem: "wiki/06 系统/没人牵的系统", model: "wiki/09 模型/顺着链接挂的模型", stage: "wiki/02 阶段/某个阶段", home: "wiki/00 总入口/个人操作系统", record: "sources/日记/2003.04.05" };
const summary = (id: string, extra: Partial<WikiPageSummary> = {}): WikiPageSummary => ({ id, relativePath: `${id}.md`, title: id.split("/").at(-1)!, category: "personal-lines", aliases: [], tags: [], locations: [], sources: [], excerpt: "", modifiedAt: "2026-01-01T00:00:00.000Z", isSource: false, ...extra });
const card = (id: string, title: string, sections: Array<[string, string]>): StructuredCard => ({ id, title, excerpt: `${title}的摘要`, sections: sections.map(([heading, body]) => ({ heading, body })) });
const lines = [
  card(ids.early, "早年的线", [
    ["核心判断", `先把事做完。\n\n后来看[一个阶段](${href(ids.stage)})和[被牵到的循环](${href(ids.cycle)})。`],
    ["演化脉络", "早年先学会做事。\n\n后来学会先问这件事。"],
    ["操作规则", "- 先问清楚\n- 再动手"],
    ["关键证据", `[一段记录](${href(ids.record)})`],
  ]),
  card(ids.late, "后来的线", [["核心判断", "慢慢来。"], ["演化脉络", "中间试过别的。"], ["关联页面", `[落在这里的系统](${href(ids.system)})`]]),
];
const cycles = [
  card(ids.cycle, "被牵到的循环", [
    ["循环", "公开分层 → 急于证明 → 短期行动力变强。这条线索先在高中出现。"],
    ["有效部分与代价", "能在压力下行动；但会消耗注意力。"],
    ["中断点", "先停十分钟，再决定做不做。"],
  ]),
  card(ids.looseCycle, "没人牵的循环", [["循环定义", "立了志又放下。"], ["触发", "- 定下大目标"], ["中断点", "把目标缩到今晚能做完。"]]),
];
const systems = [card(ids.system, "落在这里的系统", [["当前定义", "注意力是有限的。"], ["操作规则", "先停一下。"]]), card(ids.looseSystem, "没人牵的系统", [["当前定义", "家是后盾。"]])];
const models = [{ ...card(ids.model, "顺着链接挂的模型", [["模型定义", "先看证据。"], ["它解释什么", `[被牵到的循环](${href(ids.cycle)})`]]), pageId: ids.model } as StructuredCard];
const pages: WikiPageSummary[] = [summary(ids.early, { start: "2001-02-03", end: "2010-05-06" }), summary(ids.late, { start: "2011-07-08", end: "2020-09-01" }), summary(ids.cycle, { category: "cycles" }), summary(ids.looseCycle, { category: "cycles" }), summary(ids.system, { category: "systems" }), summary(ids.looseSystem, { category: "systems" }), summary(ids.stage, { category: "life-stages", title: "某个阶段", start: "2005-09-01" }), summary(ids.record, { category: "sources", isSource: true })];
const overview = { ...summary("wiki/09 模型/模型总览", { category: "mental-models" }), markdown: "", renderedMarkdown: "", properties: {}, sections: [], outgoingLinks: [], incomingLinks: [] } as WikiPage;
const homePage = (markdown: string): WikiPage => ({ ...summary(ids.home, { category: "home", title: "个人操作系统" }), markdown, renderedMarkdown: markdown, properties: {}, sections: [], outgoingLinks: [], incomingLinks: [] });
const data: Record<string, unknown> = {
  "/api/views/cards/personal-lines": lines, "/api/views/cards/cycles": cycles, "/api/views/cards/systems": systems, "/api/views/cards/mental-models": models,
  "/api/views/mental-models": { page: overview, sections: [] }, "/api/pages?sources=false": pages,
};
const state: Record<string, { loading?: boolean; error?: string }> = {};

let dom: ReturnType<typeof install>;
let root: ReturnType<typeof createRoot>;
const spy: { seen?: { path: string; search: string }; agent?: AgentContext } = {};
function Spy() {
  const location = useLocation();
  const context = useInspector()?.context;
  useEffect(() => { spy.agent = context; spy.seen = { path: location.pathname, search: location.search }; }, [context, location.pathname, location.search]);
  return null;
}
const mount = (revision = 0) => act(async () => { root.render(<MemoryRouter initialEntries={["/insights"]}><InspectorProvider><GrowthHub revision={revision} /><Spy /></InspectorProvider></MemoryRouter>); });
const text = (node: MiniNode | null | undefined): string => node instanceof MiniText ? node.nodeValue : node?.childNodes.map((child) => text(child)).join("") ?? "";
const findAll = (predicate: (node: MiniElement) => boolean) => dom.document.body.findAll(predicate);
const buttons = (scope: MiniElement = dom.document.body) => scope.findAll((node) => node.tagName === "button");
const button = (label: string, scope?: MiniElement) => buttons(scope).find((node) => text(node) === label);
const buttonWith = (fragment: string, scope?: MiniElement) => buttons(scope).find((node) => text(node).includes(fragment));
const byClass = (name: string, scope: MiniElement = dom.document.body) => scope.findAll((node) => node.classList.contains(name));
const lines_ = () => byClass("insights-line");
const clues_ = (scope: MiniElement = dom.document.body) => byClass("insights-clue", scope);
const click = async (target: MiniElement | undefined) => { if (!target) throw new Error("要点的元素不在页面上"); await act(async () => { dom.fire(target, "click"); }); };
const openLine = async (title: string) => { const line = lines_().find((node) => text(node).includes(title))!; await click(button(title, line)); return line; };

beforeEach(() => {
  dom = install();
  for (const key of Object.keys(state)) delete state[key];
  data["/api/views/cards/personal-lines"] = lines;
  data["/api/views/cards/cycles"] = cycles;
  data["/api/views/cards/systems"] = systems;
  data["/api/views/cards/mental-models"] = models;
  data["/api/views/mental-models"] = { page: overview, sections: [] };
  data["/api/pages?sources=false"] = pages;
  delete data[apiPageHref(ids.home)];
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

describe("the understanding-self page", () => {
  it("shows the one-sentence gist, two main threads on the table, and the four-clue legend in the rail", async () => {
    await mount();
    const page = text(dom.document.body);
    expect(page).toContain("先读这一句 · 30 秒");
    expect(page).toContain("由 7 条判断归纳");
    expect(page).toContain("这 2 条主线连成一条路");
    expect(page).toContain("早年的线");
    expect(page).toContain("后来的线");
    expect(page).toContain("2 条主线");
    expect(page).toContain("7 条判断里的骨架，其余 5 条挂在主线下面");
    expect(lines_()).toHaveLength(2);
    expect(clues_()).toHaveLength(0);
    const first = lines_()[0]!;
    expect(text(first)).toContain("先把事做完。");
    expect(text(first)).toContain("牵着 2 条线索 · 1 条依据");
    expect(text(first)).toContain("展开来龙去脉");
    const toc = byClass("insights-toc")[0]!;
    expect(text(toc)).toContain("一句话结论");
    expect(text(toc)).toContain("01早年的线");
    expect(text(toc)).toContain("已读 0 / 2 条主线");
    expect(byClass("insights-legend")[0]!.findAll((node) => node.tagName === "li")).toHaveLength(4);
    for (const label of ["个人主线", "反复循环", "现实系统", "思维模型", "哪条长期故事正在被澄清", "什么在反复，在哪里能中断", "现实现在怎样运转", "用什么判断"]) expect(page).toContain(label);
    expect(spy.seen).toEqual({ path: "/insights", search: "" });
  });

  it("reads the first thread from the top, unfolding its story, current practice, clues and evidence", async () => {
    await mount();
    await click(button("从第一条开始读"));
    expect(lines_()).toHaveLength(2);
    const first = lines_()[0]!;
    expect(first.classList.contains("is-open")).toBe(true);
    expect(button("早年的线", first)!.getAttribute("aria-expanded")).toBe("true");
    expect(text(first)).toContain("它是怎么走过来的");
    expect(text(first)).toContain("演化脉络");
    expect(text(first)).toContain("所以，现在的做法");
    expect(text(first)).toContain("先问清楚");
    expect(text(first)).toContain("它牵着这些线索");
    expect(text(first)).toContain("反复循环被牵到的循环");
    expect(text(first)).toContain("模型顺着链接挂的模型");
    expect(text(first)).toContain("依据 · 1 条");
    expect(first.scrolled.length).toBeGreaterThan(0);
    expect(text(byClass("insights-toc")[0]!)).toContain("已读 1 / 2 条主线");
    expect(byClass("insights-read-dot")).toHaveLength(1);
  });

  it("toggles a thread by its title, and expands or collapses all threads with the section link", async () => {
    await mount();
    const first = await openLine("早年的线");
    expect(text(first)).toContain("所以，现在的做法");
    await click(button("早年的线", first));
    expect(text(first)).not.toContain("所以，现在的做法");
    expect(text(button("全部展开")!)).toBe("全部展开");
    await click(button("全部展开"));
    expect(text(lines_()[0]!)).toContain("所以，现在的做法");
    expect(text(lines_()[1]!)).toContain("所以，现在的做法");
    expect(text(lines_()[1]!)).toContain("先停一下");
    expect(text(byClass("insights-toc")[0]!)).toContain("已读 2 / 2 条主线");
    await click(button("全部收起"));
    expect(lines_().every((line) => !line.classList.contains("is-open"))).toBe(true);
    expect(text(byClass("insights-toc")[0]!)).toContain("已读 2 / 2 条主线");
  });

  it("opens a clue right under its thread, with its summary, flow, break point, details and inward clues", async () => {
    await mount();
    const line = await openLine("早年的线");
    const clueButton = buttonWith("被牵到的循环", line)!;
    expect(clueButton.getAttribute("aria-expanded")).toBe("false");
    await click(clueButton);
    expect(spy.seen).toEqual({ path: "/insights", search: "" });
    expect(clueButton.getAttribute("aria-expanded")).toBe("true");
    expect(clues_()).toHaveLength(1);
    const clue = clues_()[0]!;
    expect(line.findAll((node) => node.classList.contains("insights-nest")).includes(clue.closest(".insights-nest")!)).toBe(true);
    expect(text(clue)).toContain("被牵到的循环");
    expect(text(clue)).toContain("这条线索先在高中出现。");
    expect(text(clue)).toContain("公开分层→急于证明→短期行动力变强");
    expect(text(clue)).toContain("在这里打断");
    expect(text(clue)).toContain("先停十分钟，再决定做不做。");
    expect(text(clue)).toContain("更多细节");
    expect(text(clue)).toContain("有效部分与代价");
    await click(clueButton);
    expect(clues_()).toHaveLength(0);
  });

  it("lets a clue lead further inward without leaving the page", async () => {
    await mount();
    const line = await openLine("早年的线");
    await click(buttonWith("顺着链接挂的模型", line));
    expect(clues_()).toHaveLength(1);
    const modelClue = clues_()[0]!;
    expect(text(modelClue)).toContain("先看证据。");
    expect(text(modelClue)).toContain("接着往里读");
    const nestedButton = buttonWith("被牵到的循环", modelClue)!;
    expect(nestedButton.getAttribute("aria-expanded")).toBe("false");
    await click(nestedButton);
    expect(clues_()).toHaveLength(2);
    const nested = clues_()[1]!;
    expect(modelClue.contains(nested)).toBe(true);
    expect(text(nested)).toContain("在这里打断");
    expect(spy.seen).toEqual({ path: "/insights", search: "" });
  });

  it("reveals the judgment and opens the source preview when reading links inside a thread", async () => {
    await mount();
    const line = await openLine("早年的线");
    const details = line.findAll((node) => node.classList.contains("insights-more"))[0]!;
    expect(text(details)).toContain("核心判断");
    const links = () => details.findAll((node) => node.tagName === "a");
    await click(links().find((node) => text(node) === "被牵到的循环"));
    expect(byClass("insights-clue")).toHaveLength(1);
    expect(text(byClass("insights-clue")[0]!)).toContain("先停十分钟");
    await click(links().find((node) => text(node) === "一个阶段"));
    expect(findAll((node) => node.getAttribute("data-preview") === ids.stage)).toHaveLength(1);
    expect(spy.seen?.path).toBe("/insights");
  });

  it("opens an evidence entry in the read-only preview and keeps modified clicks for the browser", async () => {
    await mount();
    const line = await openLine("早年的线");
    const item = line.findAll((node) => node.classList.contains("insights-ev-item"))[0]!;
    expect(text(item)).toContain("2003.04.05");
    expect(text(item)).toContain("一段记录");
    await click(item);
    expect(findAll((node) => node.getAttribute("data-preview") === ids.record)).toHaveLength(1);
    // 正文里的链接带修饰键时不拦，交给浏览器新标签页打开。
    const details = line.findAll((node) => node.classList.contains("insights-more"))[0]!;
    const stage = details.findAll((node) => node.tagName === "a").find((node) => text(node) === "一个阶段")!;
    const event = await act(async () => dom.fire(stage, "click", { metaKey: true }));
    expect(event.defaultPrevented).toBe(false);
    expect(findAll((node) => node.getAttribute("data-preview") === ids.stage)).toHaveLength(0);
  });

  it("lists the clues that no thread reaches under their own heading, expandable in place", async () => {
    await mount();
    const leftover = byClass("insights-leftover")[0]!;
    expect(text(leftover)).toContain("没有被主线牵到的");
    expect(text(leftover)).toContain("2 条");
    await click(buttonWith("没人牵的循环", leftover));
    const card_ = byClass("insights-clue", leftover)[0]!;
    expect(text(card_)).toContain("立了志又放下。");
    expect(text(card_)).toContain("把目标缩到今晚能做完。");
    expect(text(card_)).toContain("没人牵的循环");
    await click(buttonWith("没人牵的系统", leftover));
    expect(byClass("insights-clue", leftover)).toHaveLength(2);
  });

  it("steps to the next thread, and says so after the last one", async () => {
    await mount();
    await click(button("从第一条开始读"));
    const next = buttonWith("下一条：后来的线");
    expect(next).toBeTruthy();
    await click(next);
    const second = lines_()[1]!;
    expect(second.classList.contains("is-open")).toBe(true);
    expect(text(second)).toContain("中间试过别的");
    expect(second.scrolled.length).toBeGreaterThan(0);
    expect(text(second)).toContain("已经读完 2 条主线");
    expect(buttonWith("下一条：", second)).toBeUndefined();
    expect(buttonWith("下一条：后来的线")).toBeTruthy();
  });

  it("records a reaction to a thread, and opens a correction when it is partly or fully off", async () => {
    await mount();
    const opened = dom.on("open-context-agent");
    const line = await openLine("早年的线");
    const like = button("像", line)!;
    expect(like.getAttribute("aria-pressed")).toBe("false");
    await click(like);
    expect(like.getAttribute("aria-pressed")).toBe("true");
    expect(opened).toHaveLength(0);
    const part = button("有一部分不对", line)!;
    await click(part);
    expect(part.getAttribute("aria-pressed")).toBe("true");
    expect(like.getAttribute("aria-pressed")).toBe("false");
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ detail: { mode: "read", intent: "fix", quote: { kind: "line", title: "早年的线" }, outputTarget: { kind: "page-revision", pageId: "wiki/01 主线/早年的线" } } });
    await click(button("不像", line));
    expect(opened).toHaveLength(2);
  });

  it("lets the reader talk about one thread with just that thread as background", async () => {
    await mount();
    const opened = dom.on("open-context-agent");
    const line = await openLine("早年的线");
    await click(button("聊聊这条", line));
    expect(opened).toHaveLength(1);
    const { detail } = opened[0] as { detail: any };
    expect(detail).toMatchObject({ mode: "read", intent: "chat", outputTarget: { kind: "page-revision", pageId: "wiki/01 主线/早年的线", label: "早年的线" }, quote: { kind: "line", title: "早年的线", pageId: "wiki/01 主线/早年的线" } });
    expect(detail.quote.content).toContain("先把事做完。");
    expect(detail.quote.content).toContain("先问清楚 再动手");
    expect(detail.quote.content).not.toContain("后来的线");
    expect(detail.quote.segments.map((segment: { key: string }) => segment.key)).toEqual(["take", "stage-0", "rule"]);
  });

  it("carries the thread being read when nothing else is clicked", async () => {
    await mount();
    expect(spy.agent?.focus).toBeUndefined();
    const toc = byClass("insights-toc")[0]!;
    await click(buttonWith("早年的线", toc));
    expect(spy.agent?.focus).toMatchObject({ kind: "line", title: "早年的线" });
    expect(spy.agent?.focus?.content).toContain("先把事做完。");
    expect(spy.agent?.focus?.content).not.toContain("后来的线");
  });

  it("jumps from the table of contents and marks the section that is being read", async () => {
    await mount();
    const toc = byClass("insights-toc")[0]!;
    const firstItem = buttonWith("一句话结论", toc)!;
    const lineItem = buttonWith("后来的线", toc)!;
    expect(firstItem.getAttribute("aria-current")).toBe("location");
    expect(lineItem.getAttribute("aria-current")).toBeNull();
    await click(lineItem);
    expect(lineItem.getAttribute("aria-current")).toBe("location");
    expect(firstItem.getAttribute("aria-current")).toBeNull();
    expect(lines_()[1]!.scrolled.length).toBeGreaterThan(0);
    // 滚动页面时目录跟着换：后来的线已经滚到顶端以上。
    await act(async () => {
      byClass("insights-gist")[0]!.getBoundingClientRect = () => ({ top: -400, left: 0, right: 0, bottom: 0, width: 0, height: 0 });
      lines_()[0]!.getBoundingClientRect = () => ({ top: -300, left: 0, right: 0, bottom: 0, width: 0, height: 0 });
      lines_()[1]!.getBoundingClientRect = () => ({ top: 40, left: 0, right: 0, bottom: 0, width: 0, height: 0 });
      dom.scroll();
    });
    expect(buttonWith("后来的线", toc)!.getAttribute("aria-current")).toBe("location");
  });

  it("prefers the highest judgment in the home page for the one-sentence gist", async () => {
    const markdown = "---\ntype: wiki\n---\n# 个人操作系统\n\n## 当前最高判断\n\n你不是缺少道理，而是需要**把道理压回动作的系统**。\n\n## 其他\n\n不显示。";
    data["/api/pages?sources=false"] = [...pages, summary(ids.home, { category: "home", title: "个人操作系统" })];
    data[apiPageHref(ids.home)] = homePage(markdown);
    await mount();
    const gist = byClass("insights-gist")[0]!;
    expect(text(gist)).toContain("你不是缺少道理，而是需要把道理压回动作的系统。");
    expect(gist.findAll((node) => node.tagName === "mark").map(text)).toEqual(["把道理压回动作的系统"]);
    expect(text(gist)).not.toContain("不显示");
  });

  it("keeps the page up while a whole page is fetched for a judgment without sections, and handles failures", async () => {
    data["/api/views/cards/mental-models"] = [];
    data["/api/views/mental-models"] = { page: overview, sections: [] };
    data["/api/views/cards/cycles"] = [...cycles, card("wiki/04 循环/没分小节的循环", "没分小节的循环", [])];
    const whole: Record<string, WikiPage> = { [apiPageHref("wiki/04 循环/没分小节的循环")]: { ...overview, id: "wiki/04 循环/没分小节的循环", relativePath: "wiki/04 循环/没分小节的循环.md", markdown: "", renderedMarkdown: "# 没分小节的循环\n\n没分小节时，正文从整页里补。\n\n后面还有一段。" } };
    mocks.api.mockImplementation((url: string) => Promise.resolve(whole[url]));
    const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    await mount();
    await settle();
    await click(buttonWith("没分小节的循环", byClass("insights-leftover")[0]!));
    const card_ = byClass("insights-clue", byClass("insights-leftover")[0]!)[0]!;
    expect(text(card_)).toContain("没分小节时，正文从整页里补。");
    expect(text(card_)).toContain("后面还有一段。");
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
  });

  it("publishes the page as context for the assistant", async () => {
    await mount();
    expect(spy.agent).toMatchObject({ scope: "理解自己", defaultMode: "read" });
  });
});
