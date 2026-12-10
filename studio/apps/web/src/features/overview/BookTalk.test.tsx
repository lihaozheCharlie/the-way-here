import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentContextIdentity, type AgentContext } from "../collaboration/model";
import { nextPlace, tailLeftAlone, useDockedContext } from "./BookTalk";

// 这里没有 DOM 测试环境。树只渲染 null 时 React 只读这几个字段（同 use-api.test.tsx）。
const body = { tagName: "BODY", nodeType: 1 };
class Element {}
const browser = { event: undefined, HTMLIFrameElement: Element, HTMLInputElement: Element, HTMLTextAreaElement: Element, document: { body, activeElement: body } };
const container = { nodeType: 1, tagName: "DIV", ownerDocument: { body, defaultView: browser, addEventListener: () => undefined }, addEventListener: () => undefined };

let handed: AgentContext | undefined;
let root: ReturnType<typeof createRoot>;
function Probe({ topic, context }: { topic: string; context: AgentContext | undefined }) {
  const value = useDockedContext(topic, context);
  useEffect(() => { handed = value; });
  return null;
}
const render = (topic: string, context: AgentContext | undefined) => act(async () => { root.render(<Probe topic={topic} context={context} />); });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("window", browser);
  vi.stubGlobal("document", browser.document);
  handed = undefined;
  root = createRoot(container as unknown as HTMLElement);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  vi.unstubAllGlobals();
});

describe("the page context handed to a conversation dock", () => {
  const fromRuns = { scope: "值得聊聊", title: "review-talk 第 1 轮", suggestions: [] };
  const fromToday = { scope: "值得聊聊", title: "这次移动对你意味着什么？", summary: "已有的理解\n为什么值得聊", suggestions: [] };

  it("stays the one given when the dock mounted although the page recomputes it from data that arrived late", async () => {
    await render("journey:journey-t001", undefined);
    await render("journey:journey-t001", fromRuns);
    expect(handed).toBe(fromRuns);
    await render("journey:journey-t001", fromToday);
    expect(handed).toBe(fromRuns);
    expect(agentContextIdentity(handed!)).toBe(agentContextIdentity(fromRuns));
    expect(agentContextIdentity(handed!)).not.toBe(agentContextIdentity(fromToday));
  });

  it("is not fixed while the page has nothing to hand over yet", async () => {
    await render("journey:journey-t001", undefined);
    await render("journey:journey-t001", undefined);
    expect(handed).toBeUndefined();
    await render("journey:journey-t001", fromToday);
    expect(handed).toBe(fromToday);
    await render("journey:journey-t001", fromRuns);
    expect(handed).toBe(fromToday);
  });

  it("follows the reader to another topic", async () => {
    await render("journey:journey-t001", fromRuns);
    await render("recent-moment", fromToday);
    expect(handed).toBe(fromToday);
    await render("journey:journey-t001", fromToday);
    expect(handed).toBe(fromToday);
  });
});

describe("where a reader lands when the conversation's columns change", () => {
  it("opens a paged conversation on its first column", () => {
    expect(nextPlace(undefined, { page: 0, count: 5 })).toEqual({ page: 0, count: 5, atLatest: false });
  });

  it("counts a conversation that fits one column as being at the latest", () => {
    expect(nextPlace(undefined, { page: 0, count: 1 })).toEqual({ page: 0, count: 1, atLatest: true });
  });

  it("carries the reader to the new last column when words arrive while they are at the latest one", () => {
    expect(nextPlace({ page: 4, count: 5, atLatest: true }, { page: 4, count: 7 })).toEqual({ page: 6, count: 7, atLatest: true });
  });

  it("leaves the reader alone when words arrive while they are reading an earlier column", () => {
    expect(nextPlace({ page: 2, count: 5, atLatest: false }, { page: 2, count: 8 })).toEqual({ page: 2, count: 8, atLatest: false });
  });

  it("remembers where the reader was when the thread is mounted again and the pager starts over", () => {
    expect(nextPlace({ page: 6, count: 7, atLatest: true }, { page: 0, count: 9 })).toEqual({ page: 8, count: 9, atLatest: true });
    expect(nextPlace({ page: 2, count: 5, atLatest: false }, { page: 0, count: 7 })).toEqual({ page: 2, count: 7, atLatest: false });
  });

  it("takes the reader as being at the latest when the columns shrink back to the one they are on", () => {
    expect(nextPlace({ page: 2, count: 5, atLatest: false }, { page: 2, count: 3 })).toEqual({ page: 2, count: 3, atLatest: true });
  });

  it("follows the reader, or the keyboard's focus, to another column when nothing else changed", () => {
    expect(nextPlace({ page: 2, count: 20, atLatest: false }, { page: 10, count: 20 })).toEqual({ page: 10, count: 20, atLatest: false });
    expect(nextPlace({ page: 19, count: 20, atLatest: true }, { page: 18, count: 20 })).toEqual({ page: 18, count: 20, atLatest: false });
    expect(nextPlace({ page: 18, count: 20, atLatest: false }, { page: 19, count: 20 })).toEqual({ page: 19, count: 20, atLatest: true });
    // 落到最后一栏以后，新来的话接着带着他走。
    expect(nextPlace({ page: 19, count: 20, atLatest: true }, { page: 19, count: 22 })).toEqual({ page: 21, count: 22, atLatest: true });
    // 上一次算出来的位置（没有新话，停着不动）接着当这一次的起点：人这时走了，也要认出来。
    const stayed = nextPlace({ page: 2, count: 20, atLatest: false }, { page: 2, count: 20 });
    expect(nextPlace(stayed, { page: 19, count: 20 })).toEqual({ page: 19, count: 20, atLatest: true });
  });

  it("does not mistake a conversation mounted again at its first column for the reader walking back", () => {
    expect(nextPlace({ page: 6, count: 7, atLatest: true }, { page: 0, count: 7 }, true)).toEqual({ page: 6, count: 7, atLatest: true });
    expect(nextPlace({ page: 5, count: 7, atLatest: false }, { page: 0, count: 7 }, true)).toEqual({ page: 5, count: 7, atLatest: false });
  });
});

describe("the small row at the end of an answer", () => {
  it("is left alone when it sits in a column after the words", () => {
    expect(tailLeftAlone(3, 4)).toBe(true);
  });

  it("is with the words when both are in the same column, or the words reach further", () => {
    expect(tailLeftAlone(3, 3)).toBe(false);
    expect(tailLeftAlone(4, 3)).toBe(false);
  });
});
