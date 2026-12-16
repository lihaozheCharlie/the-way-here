import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CaptureEntry } from "@the-way-here/shared";
import { useCaptureDraft } from "./useCaptureDraft";

const mocks = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("../../api", () => ({ api: mocks.api, hasPendingWrites: () => 0 }));

type WindowName = "popup" | "main";
type Handle = ReturnType<typeof useCaptureDraft>;
type Listener = (event: { key: string | null; newValue: string | null }) => void;
const KEY = "capture.demo";
const CONFLICT = "这条记录已在其他窗口修改，请重新从历史记录打开；当前文字仍已留在本机";

// The same rule the server applies: a draft is saved only against the revision it was last read at.
const server = { entries: new Map<string, CaptureEntry>(), puts: [] as Array<{ id: string; revision: number; text: string }> };
const store = new Map<string, string>();
const listeners: Record<WindowName, Set<Listener>> = { popup: new Set(), main: new Set() };
const views: Partial<Record<WindowName, Handle>> = {};
const roots: Partial<Record<WindowName, ReturnType<typeof createRoot>>> = {};
let acting: WindowName;

// No DOM test environment exists here. React only reads these few fields when the tree renders null.
const body = { tagName: "BODY", nodeType: 1 };
class Element {}
const browser = { event: undefined, HTMLIFrameElement: Element, HTMLInputElement: Element, HTMLTextAreaElement: Element, document: { body, activeElement: body } };
const container = () => ({ nodeType: 1, tagName: "DIV", ownerDocument: { body, defaultView: browser, addEventListener: () => undefined }, addEventListener: () => undefined });
const timers = { setTimeout: (handler: () => void, ms: number) => setTimeout(handler, ms), clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id) };
// The real `storage` event reaches every other window, only when the value changed, never the window that wrote.
const storage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => { if (store.get(key) === value) return; store.set(key, value); for (const listener of listeners[other()]) listener({ key, newValue: value }); },
  removeItem: (key: string) => { if (!store.has(key)) return; store.delete(key); for (const listener of listeners[other()]) listener({ key, newValue: null }); },
};
const other = (): WindowName => acting === "popup" ? "main" : "popup";
const install = (window: object) => { vi.stubGlobal("window", window); vi.stubGlobal("localStorage", storage); };
const neutralWindow = { ...browser, ...timers, addEventListener: () => undefined, removeEventListener: () => undefined };
const settle = async () => { for (let turn = 0; turn < 8; turn += 1) await Promise.resolve(); };
const type = async (name: WindowName, append: string) => { acting = name; await act(async () => { views[name]!.setText(views[name]!.draft.text + append); await settle(); }); };
const wait = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); await settle(); }); };
const mount = async (name: WindowName) => {
  acting = name;
  install({ ...browser, ...timers, addEventListener: (_type: string, listener: Listener) => { listeners[name].add(listener); }, removeEventListener: (_type: string, listener: Listener) => { listeners[name].delete(listener); } });
  await act(async () => {
    roots[name] = createRoot(container() as unknown as HTMLElement);
    roots[name]!.render(<Probe name={name} />);
    await settle();
  });
  install(neutralWindow);
};

function Probe({ name }: { name: WindowName }) {
  const capture = useCaptureDraft("demo", "today.capture.demo");
  useLayoutEffect(() => { views[name] = capture; });
  return null;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  server.entries.clear(); server.puts.length = 0; store.clear();
  mocks.api.mockReset();
  mocks.api.mockImplementation(async (url: string, init?: RequestInit) => {
    if (!init) return { entries: [...server.entries.values()], defaultFolder: "随手记" };
    const body = JSON.parse(String(init.body));
    if (url !== "/api/capture/draft") throw new Error(`unexpected request ${url}`);
    server.puts.push({ id: body.id, revision: body.revision, text: body.text });
    const existing = server.entries.get(body.id);
    if ((existing?.revision || 0) !== body.revision) throw new Error(CONFLICT);
    const entry = { ...existing, id: body.id, text: body.text, folder: body.folder, diaryDate: body.diaryDate, status: existing?.status ?? "draft", revision: body.revision + 1, createdAt: "2026-12-17T00:00:00.000Z", updatedAt: "2026-12-17T00:00:00.000Z" } as CaptureEntry;
    server.entries.set(body.id, entry);
    return entry;
  });
});
afterEach(async () => {
  for (const name of ["popup", "main"] as const) {
    await act(async () => { roots[name]?.unmount(); });
    delete roots[name]; delete views[name]; listeners[name].clear();
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const savedText = () => [...server.entries.values()].map(entry => entry.text).join("|");

it("parking empties the editor but keeps saying the words were set aside", async () => {
  await mount("popup");
  await type("popup", "出去走了走。");
  await wait(1500);
  expect(views.popup!.status).toBe("草稿已暂存");
  await act(async () => { await views.popup!.stash(); await settle(); });
  expect(views.popup!.draft.text).toBe("");
  expect(views.popup!.status).toBe("已暂存，稍后再整理");
  expect(savedText()).toBe("出去走了走。");
  await type("popup", "再写一句。");
  expect(views.popup!.status).toBe("正在暂存…");
});

it("typing in the capture window and then on 此刻 keeps one draft and neither window sees the conflict", async () => {
  await mount("popup"); await mount("main");
  await type("popup", "随手记窗口先写。");
  await wait(500);
  await type("main", "此刻页面接着写。");
  await wait(1500);
  expect(views.popup!.error).toBe(""); expect(views.main!.error).toBe("");
  expect(views.popup!.draft.text).toBe("随手记窗口先写。此刻页面接着写。");
  expect(views.main!.draft.text).toBe("随手记窗口先写。此刻页面接着写。");
  expect(savedText()).toBe("随手记窗口先写。此刻页面接着写。");
  expect(JSON.parse(store.get(KEY)!).text).toBe("随手记窗口先写。此刻页面接着写。");
});

it("a window opened while the other is still typing picks up those words and their revision", async () => {
  await mount("popup");
  await type("popup", "随手记窗口先写。");
  await wait(300);
  await mount("main");
  expect(views.main!.draft.text).toBe("随手记窗口先写。");
  await type("main", "此刻页面接着写。");
  await wait(1500);
  expect(views.popup!.error).toBe(""); expect(views.main!.error).toBe("");
  expect(savedText()).toBe("随手记窗口先写。此刻页面接着写。");
});

it("the window that typed is the one that saves", async () => {
  await mount("popup"); await mount("main");
  await type("popup", "随手记窗口先写。");
  await wait(1500);
  expect(server.puts).toHaveLength(1);
  expect(views.main!.draft.text).toBe("随手记窗口先写。");
});

it("words that were never saved when a window last closed are still saved when a window opens", async () => {
  store.set(KEY, JSON.stringify({ id: "found-on-disk", revision: 0, text: "关窗口前没来得及存的一句", folder: "随手记", diaryDate: "2026-12-17" }));
  await mount("main");
  await wait(1500);
  expect(server.puts).toEqual([{ id: "found-on-disk", revision: 0, text: "关窗口前没来得及存的一句" }]);
});

it("a change the other window never announced still stops at the conflict", async () => {
  await mount("popup");
  await type("popup", "先写一句。");
  await wait(1500);
  const id = views.popup!.draft.id;
  server.entries.set(id, { ...server.entries.get(id)!, text: "别处改过的", revision: 2 } as CaptureEntry);
  await type("popup", "再写一句。");
  await wait(1500);
  expect(views.popup!.error).toBe(CONFLICT);
  expect(views.popup!.draft.text).toBe("先写一句。再写一句。");
  expect(savedText()).toBe("别处改过的");
});
