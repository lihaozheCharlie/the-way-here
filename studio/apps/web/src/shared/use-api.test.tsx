import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useApi } from "./use-api";

const mocks = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("../api", () => ({ api: mocks.api }));

type Pending = { url: string; resolve: (value: unknown) => void; reject: (reason: Error) => void };
type State = ReturnType<typeof useApi<{ id: string }>>;
let requests: Pending[] = [];
let committed: State | undefined;
let root: ReturnType<typeof createRoot>;

// No DOM test environment exists here. React only reads these few fields when the tree renders null.
const body = { tagName: "BODY", nodeType: 1 };
class Element {}
const browser = { event: undefined, HTMLIFrameElement: Element, HTMLInputElement: Element, HTMLTextAreaElement: Element, document: { body, activeElement: body } };
const container = { nodeType: 1, tagName: "DIV", ownerDocument: { body, defaultView: browser, addEventListener: () => undefined }, addEventListener: () => undefined };

function Probe({ url, revision }: { url: string; revision: number }) {
  const current = useApi<{ id: string }>(url, revision);
  useEffect(() => { committed = current; });
  return null;
}
const render = (url: string, revision: number) => act(async () => { root.render(<Probe url={url} revision={revision} />); });
const settle = (action: () => void) => act(async () => { action(); await new Promise(resolve => setTimeout(resolve, 0)); });
const state = () => committed;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("window", browser);
  vi.stubGlobal("document", browser.document);
  requests = [];
  committed = undefined;
  mocks.api.mockReset();
  mocks.api.mockImplementation((url: string) => new Promise((resolve, reject) => { requests.push({ url, resolve, reject }); }));
  root = createRoot(container as unknown as HTMLElement);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  vi.unstubAllGlobals();
});

it("reports a failed first load as error and loads again on a new revision", async () => {
  await render("/api/first", 0);
  expect(state()).toEqual({ data: undefined, loading: true, error: undefined, refreshError: undefined });
  await settle(() => requests[0]!.reject(new Error("知识库不存在")));
  expect(state()).toEqual({ data: undefined, loading: false, error: "知识库不存在", refreshError: undefined });
  await render("/api/first", 1);
  expect(state()).toMatchObject({ data: undefined, loading: true, error: undefined });
  await settle(() => requests[1]!.resolve({ id: "first" }));
  expect(state()).toEqual({ data: { id: "first" }, loading: false, error: undefined, refreshError: undefined });
});

it("keeps the last good data and reports a failed refresh as refreshError", async () => {
  await render("/api/first", 0);
  await settle(() => requests[0]!.resolve({ id: "first" }));
  await render("/api/first", 1);
  expect(state()).toMatchObject({ data: { id: "first" }, loading: false });
  await settle(() => requests[1]!.reject(new Error("网络中断")));
  expect(state()).toEqual({ data: { id: "first" }, loading: false, error: undefined, refreshError: "网络中断" });
  await render("/api/first", 2);
  expect(state()).toMatchObject({ data: { id: "first" }, refreshError: "网络中断" });
  await settle(() => requests[2]!.resolve({ id: "second" }));
  expect(state()).toEqual({ data: { id: "second" }, loading: false, error: undefined, refreshError: undefined });
});

it("treats a new url as a first load again", async () => {
  await render("/api/first", 0);
  await settle(() => requests[0]!.resolve({ id: "first" }));
  await render("/api/first", 1);
  await settle(() => requests[1]!.reject(new Error("网络中断")));
  expect(state()?.refreshError).toBe("网络中断");
  await render("/api/second", 1);
  expect(state()).toMatchObject({ data: undefined, loading: true, refreshError: undefined });
  await settle(() => requests[2]!.reject(new Error("页面不存在")));
  expect(state()).toEqual({ data: undefined, loading: false, error: "页面不存在", refreshError: undefined });
});
