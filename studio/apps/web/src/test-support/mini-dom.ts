import { vi } from "vitest";

/* 仓库里没有 DOM 测试环境，也不能为测试加依赖。 */
export class MiniNode {
  nodeType = 0;
  parentNode: MiniNode | null = null;
  childNodes: MiniNode[] = [];
  get children() { return this.childNodes.filter((n) => n instanceof MiniElement); }
  get firstChild(): MiniNode | null { return this.childNodes[0] ?? null; }
  get lastChild(): MiniNode | null { return this.childNodes.at(-1) ?? null; }
  get nextSibling(): MiniNode | null { return this.parentNode?.childNodes[this.parentNode.childNodes.indexOf(this) + 1] ?? null; }
  appendChild(child: MiniNode) { child.parentNode?.removeChild(child); child.parentNode = this; this.childNodes.push(child); return child; }
  insertBefore(child: MiniNode, before: MiniNode | null) { child.parentNode?.removeChild(child); child.parentNode = this; const at = before ? this.childNodes.indexOf(before) : -1; if (at < 0) this.childNodes.push(child); else this.childNodes.splice(at, 0, child); return child; }
  removeChild(child: MiniNode) { const at = this.childNodes.indexOf(child); if (at >= 0) this.childNodes.splice(at, 1); child.parentNode = null; return child; }
  contains(node: MiniNode | null | undefined): boolean { for (let current = node; current; current = current.parentNode) if (current === this) return true; return false; }
}
export class MiniText extends MiniNode {
  nodeType = 3;
  get data() { return this.nodeValue; }
  toJSON() { return this.nodeValue; }
  constructor(public nodeValue: string) { super(); }
}
class MiniComment extends MiniNode { nodeType = 8; constructor(public nodeValue: string) { super(); } }

const kebab = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

function matches(element: MiniElement, selector: string): boolean {
  if (selector.includes(":modal")) return false;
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

export class MiniElement extends MiniNode {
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
  getAttributeNames() { return [...this.attributes.keys()]; }
  setAttributeNS(_ns: string, name: string, value: unknown) { this.setAttribute(name, value); }
  removeAttributeNS(_ns: string, name: string) { this.removeAttribute(name); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  hasAttribute(name: string) { return this.attributes.has(name); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  addEventListener(type: string, listener: (event: unknown) => void, options?: boolean | { capture?: boolean }) { this.listeners.push({ type, capture: typeof options === "object" ? Boolean(options.capture) : Boolean(options), listener }); }
  removeEventListener(type: string, listener: (event: unknown) => void) { this.listeners = this.listeners.filter((item) => !(item.type === type && item.listener === listener)); }
  matches(selector: string): boolean { return selector === ":focus-visible" ? this.ownerDocument.focusVisible : matches(this, selector); }
  closest(selector: string): MiniElement | null { return upFrom(this, (node) => matches(node, selector)); }
  querySelectorAll(selector: string): MiniElement[] { return this.findAll((node) => matches(node, selector)); }
  getElementsByTagName(tag: string) { const want = tag.toLowerCase(); return this.findAll((node) => want === "*" || node.tagName === want); }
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
  show() { this.setAttribute("open", ""); }
  close() { this.removeAttribute("open"); }
  get open() { return this.hasAttribute("open"); }
}
class MiniDocument extends MiniNode {
  nodeType = 9;
  focusVisible = false;
  body = new MiniElement("body", this);
  constructor() { super(); this.body.parentNode = this; }
  documentElement = { dataset: {} as Record<string, string>, lang: "" };
  activeElement: MiniNode = this.body;
  createElement(tag: string) { return new MiniElement(tag, this); }
  createElementNS(_namespace: string, tag: string) { return new MiniElement(tag, this); }
  createTextNode(value: string) { return new MiniText(value); }
  createComment(value: string) { return new MiniComment(value); }
  addEventListener() {}
  removeEventListener() {}
  querySelectorAll(selector: string) { return this.body.querySelectorAll(selector); }
  querySelector(selector: string) { return this.querySelectorAll(selector)[0] ?? null; }
  getElementById(id: string) { return this.body.findAll((node) => node.getAttribute("id") === id)[0] ?? null; }
}

type Event_ = { type: string; target: MiniElement; button: number; defaultPrevented: boolean; stopped: boolean; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean; preventDefault(): void; stopPropagation(): void };

export function installMiniDom() {
  const document = new MiniDocument();
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const window = {
    document, HTMLIFrameElement: class {}, HTMLInputElement: class {}, HTMLTextAreaElement: class {}, event: undefined,
    innerWidth: 1380, innerHeight: 805, location: { href: "http://localhost/insights", origin: "http://localhost", pathname: "/insights", search: "" },
    addEventListener: (type: string, listener: (event: unknown) => void) => { listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)); },
    removeEventListener: (type: string, listener: (event: unknown) => void) => { listeners.get(type)?.delete(listener); },
    dispatchEvent: (event: { type: string }) => { for (const listener of [...listeners.get(event.type) ?? []]) listener(event); return true; },
  };
  (window as Record<string, unknown>).HTMLElement = MiniElement;
  vi.stubGlobal("HTMLElement", MiniElement);
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("navigator", { userAgent: "node" });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // 捕获监听先于冒泡监听，和在根节点上真实派发一样；捕获里叫停了就不再冒泡。
  const fire = (target: MiniElement, type: string, init: Record<string, unknown> = {}) => {
    const path: unknown[] = [];
    for (let current: MiniNode | null = target; current; current = current.parentNode) path.push(current);
    path.push(window);
    const event: Event_ & { composedPath(): unknown[]; stopImmediatePropagation(): void } = { type, target, button: 0, defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, stopImmediatePropagation() { this.stopped = true; }, composedPath: () => path, ...init };
    const chain: MiniElement[] = [];
    for (let current: MiniNode | null = target; current; current = current.parentNode) if (current instanceof MiniElement) chain.push(current);
    for (const listener of [...(listeners.get(type) ?? [])]) { if (event.stopped) return event; listener(event); }
    for (const node of [...chain].reverse()) {
      for (const item of [...node.listeners]) { if (event.stopped) return event; if (item.type === type && item.capture) item.listener(event); }
    }
    for (const node of chain) {
      for (const item of [...node.listeners]) { if (event.stopped) return event; if (item.type === type && !item.capture) item.listener(event); }
    }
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
    key: (key: string) => {
      const event = { key, isComposing: false, defaultPrevented: false, repeat: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopImmediatePropagation() { this.stopped = true; } };
      for (const listener of [...(listeners.get("keydown") ?? [])]) { if (event.stopped) break; listener(event); }
      return event;
    },
    on: (type: string) => { const seen: unknown[] = []; const listener = (event: unknown) => { seen.push(event); }; listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)); return seen; },
  };
}
