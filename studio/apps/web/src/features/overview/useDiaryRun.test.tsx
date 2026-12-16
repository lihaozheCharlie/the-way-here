import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentGlobalSettings, AgentRuntimeDescriptor, WikiRun } from "@the-way-here/shared";
import { useDiaryRun } from "./useDiaryRun";

const mocks = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("../../api", () => ({ api: mocks.api, hasPendingWrites: () => 0 }));

type Handle = ReturnType<typeof useDiaryRun>;
let view: Handle | undefined;
let root: ReturnType<typeof createRoot> | undefined;

// No DOM test environment exists here. React only reads these few fields when the tree renders null.
const body = { tagName: "BODY", nodeType: 1 };
class Element {}
const browser = { event: undefined, HTMLIFrameElement: Element, HTMLInputElement: Element, HTMLTextAreaElement: Element, document: { body, activeElement: body } };
const container = () => ({ nodeType: 1, tagName: "DIV", ownerDocument: { body, defaultView: browser, addEventListener: () => undefined }, addEventListener: () => undefined });
const settle = async () => { for (let turn = 0; turn < 8; turn += 1) await Promise.resolve(); };

function Probe() {
  const diary = useDiaryRun("demo");
  useLayoutEffect(() => { view = diary; });
  return null;
}

const settings = (runtimeId: AgentGlobalSettings["runtimeId"]): AgentGlobalSettings => ({
  runtimeId, codex: { model: "codex-model", effort: "high" }, thirdParty: { providerId: "deepseek", model: "deepseek-model", effort: "high", apiKeyConfigured: false, apiKeyConfiguredProviders: [], ready: false },
});
const runtime = (id: AgentRuntimeDescriptor["id"], available: boolean, models = 1): AgentRuntimeDescriptor => ({
  id, displayName: id, available, reason: available ? undefined : "运行时未启用", models: Array.from({ length: models }, (_, index) => ({ runtimeId: id, id: `${id}-${index}`, displayName: `${id} ${index}`, supportedReasoningEfforts: [] })),
});
// The server's answer to a diary run that was accepted.
const run = { id: "run-accepted", knowledgeBaseId: "demo", status: "preparing", outputTarget: { kind: "life-record", captureId: "draft-1" } } as unknown as WikiRun;
const words = { id: "draft-1", revision: 2, text: "出去走了走，风很大。", folder: "随手记", diaryDate: "2026-12-17" };
const runsSent = () => mocks.api.mock.calls.filter(call => call[1]?.method === "POST" && call[0] === "/api/runs");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("window", { ...browser, setTimeout: (handler: () => void, ms: number) => setTimeout(handler, ms), clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id), addEventListener: () => undefined, removeEventListener: () => undefined });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.api.mockReset();
});
afterEach(async () => {
  await act(async () => { root?.unmount(); });
  root = undefined; view = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function mount() {
  await act(async () => {
    root = createRoot(container() as unknown as HTMLElement);
    root!.render(<Probe />);
    await settle();
  });
}

it("sends no diary run while no model is ready, and keeps the words where they are", async () => {
  mocks.api.mockImplementation(async (url: string) => url === "/api/agent-settings" ? settings("codex") : [runtime("codex", false), runtime("pi", false)]);
  await mount();
  let sent: boolean | undefined;
  await act(async () => { sent = await view!.start(words); await settle(); });
  expect(sent).toBe(false);
  expect(runsSent()).toHaveLength(0);
  expect(view!.runId).toBe("");
  expect(view!.starting).toBe(false);
});

it("sends the diary run once a model is ready", async () => {
  mocks.api.mockImplementation(async (url: string, init?: RequestInit) => init?.method === "POST" ? run : url === "/api/agent-settings" ? settings("codex") : [runtime("codex", true), runtime("pi", false)]);
  await mount();
  let sent: boolean | undefined;
  await act(async () => { sent = await view!.start(words); await settle(); });
  expect(sent).toBe(true);
  expect(runsSent()).toHaveLength(1);
  expect(JSON.parse(String(runsSent()[0]![1]!.body)).displayPrompt).toBe(words.text);
  expect(view!.runId).toBe("run-accepted");
});
