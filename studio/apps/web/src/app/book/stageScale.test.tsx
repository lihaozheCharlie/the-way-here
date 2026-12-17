import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useStageScale } from "./stageScale";

// 没有 DOM 测试环境，照 useCaptureDraft 的做法给 React 几个它会用到的字段；窗口大小由测试报，
// ResizeObserver 用替身，测试里能手动报一次「大小变了」。
const body = { tagName: "BODY", nodeType: 1 };
const browser = { event: undefined, HTMLIFrameElement: class {}, HTMLInputElement: class {}, HTMLTextAreaElement: class {}, document: { body, activeElement: body } };
const container = () => ({ nodeType: 1, tagName: "DIV", ownerDocument: { body, defaultView: browser, addEventListener: () => undefined }, addEventListener: () => undefined });
const fitted = (width: number, height: number) => Math.min(width / 1240, height / 800) * 0.98;

let observers: Array<() => void>;
class ResizeObserverStub {
  constructor(private callback: () => void) {}
  observe() { observers.push(this.callback); }
  disconnect() {}
}
let root: ReturnType<typeof createRoot> | undefined;
let current = () => 0;
function Probe() {
  const scale = useStageScale();
  useLayoutEffect(() => { current = () => scale; });
  return null;
}

async function open(width: number, height: number) {
  observers = [];
  const listeners = new Set<() => void>();
  vi.stubGlobal("window", { ...browser, innerWidth: width, innerHeight: height, addEventListener: (_type: string, listener: () => void) => { listeners.add(listener); }, removeEventListener: (_type: string, listener: () => void) => { listeners.delete(listener); } });
  vi.stubGlobal("document", { ...browser.document, documentElement: {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  await act(async () => { root = createRoot(container() as unknown as HTMLElement); root.render(<Probe />); for (let turn = 0; turn < 8; turn += 1) await Promise.resolve(); });
  return {
    scale: () => current(),
    resize: async (nextWidth: number, nextHeight: number) => {
      await act(async () => { Object.assign(window, { innerWidth: nextWidth, innerHeight: nextHeight }); for (const listener of [...listeners]) listener(); });
    },
  };
}

afterEach(async () => { await act(async () => root?.unmount()); root = undefined; vi.unstubAllGlobals(); });

it("fits the stage to the window and follows the window when it is resized", async () => {
  const book = await open(1380, 900);
  expect(book.scale()).toBeCloseTo(fitted(1380, 900), 8);
  await book.resize(1380, 833);
  expect(book.scale()).toBeCloseTo(fitted(1380, 833), 8);
  await book.resize(1100, 760);
  expect(book.scale()).toBeCloseTo(fitted(1100, 760), 8);
});

it("catches a window that was squeezed before the page started listening, with no resize event", async () => {
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  const book = await open(1380, 900);
  expect(book.scale()).toBeCloseTo(fitted(1380, 900), 8);
  // 窗口在监听挂上之前被系统压矮：没有 resize 事件，只有观察者按当前大小报的那一次。
  await act(async () => { Object.assign(window, { innerHeight: 833 }); for (const report of [...observers]) report(); });
  expect(book.scale()).toBeCloseTo(fitted(1380, 833), 8);
});
