import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentGlobalSettings, AgentProviderPreset, AgentRuntimeDescriptor } from "@the-way-here/shared";

// 这里没有 DOM 测试环境。树只渲染 null 时 React 只读这几个字段（同 Collaboration.test.tsx）。
const body = { tagName: "BODY", nodeType: 1 };
class Element {}
const browser = { event: undefined, HTMLIFrameElement: Element, HTMLInputElement: Element, HTMLTextAreaElement: Element, setTimeout, clearTimeout, document: { body, activeElement: body, documentElement: { dataset: {} }, querySelector: () => null } };
const container = { nodeType: 1, tagName: "DIV", ownerDocument: { body, defaultView: browser, addEventListener: () => undefined }, addEventListener: () => undefined };

const mocks = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("../../api", () => ({ api: mocks.api }));
import { useAgentSelection } from "./AgentSettings";
import { useAgentSelection as useBookAgentSelection } from "./BookAgentSettings";

const settings = (runtimeId: AgentGlobalSettings["runtimeId"]): AgentGlobalSettings => ({
  runtimeId, codex: { model: "saved-model", effort: "high" },
  thirdParty: { providerId: "demo", model: "third-model", effort: "high", apiKeyConfigured: false, apiKeyConfiguredProviders: [], ready: false },
} as AgentGlobalSettings);
const providers = [{
  id: "demo", displayName: "Demo",
  models: [{ id: "third-model", displayName: "Third model", description: "", supportedReasoningEfforts: ["low", "high"], defaultReasoningEffort: "high" }],
}] as unknown as AgentProviderPreset[];
const runtime = (id: AgentRuntimeDescriptor["id"], available: boolean, models: string[]): AgentRuntimeDescriptor => ({
  id, displayName: id, available, reason: available ? undefined : "模型列表取不到",
  models: models.map((model) => ({ runtimeId: id, id: model, displayName: model, description: "", supportedReasoningEfforts: ["low", "high"], defaultReasoningEffort: "high" })),
} as AgentRuntimeDescriptor);
// 服务端的目录不等任何模型列表：没被点名取过的运行方式，models 是空的。
const bareCatalog = () => [runtime("codex", true, []), runtime("pi", true, [])];

let agent: ReturnType<typeof useAgentSelection>;
function Probe({ hook, revision = 0 }: { hook: typeof useAgentSelection; revision?: number }) {
  const value = hook(revision);
  useEffect(() => { agent = value; });
  return null;
}
let root: ReturnType<typeof createRoot>;
const settle = async (rounds = 6) => { await act(async () => { for (let round = 0; round < rounds; round++) await Promise.resolve(); }); };
const asked = () => mocks.api.mock.calls.map((call) => call[0] as string);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("window", browser);
  vi.stubGlobal("document", browser.document);
  mocks.api.mockReset();
  root = createRoot(container as unknown as HTMLElement);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  vi.unstubAllGlobals();
});

describe.each([["default", useAgentSelection], ["book", useBookAgentSelection]] as const)("%s appearance: model settings", (_appearance, hook) => {
  it("never asks Codex for anything while third-party models are the chosen runtime", async () => {
    mocks.api.mockImplementation(async (url: string) => {
      if (url === "/api/agent-settings") return settings("pi");
      if (url === "/api/agent-runtimes") return bareCatalog();
      if (url === "/api/agent-provider-presets") return providers;
      throw new Error(`unexpected request: ${url}`);
    });
    await act(async () => { root.render(<Probe hook={hook} />); });
    await settle();
    expect(agent.loading).toBe(false);
    expect([agent.runtimeId, agent.model, agent.effort]).toEqual(["pi", "global-third-party/third-model", "high"]);
    expect(asked().filter((url) => url.includes("models="))).toEqual([]);
  });

  it("asks for Codex's model list once Codex is chosen, and keeps the saved model while it is on its way", async () => {
    let deliver: (value: AgentRuntimeDescriptor[]) => void = () => undefined;
    mocks.api.mockImplementation(async (url: string) => {
      if (url === "/api/agent-settings") return settings("codex");
      if (url === "/api/agent-runtimes") return bareCatalog();
      if (url === "/api/agent-provider-presets") return providers;
      // 连不上 OpenAI 的网络下，这一问要等 Codex 那边超时。
      if (url === "/api/agent-runtimes?models=codex") return new Promise<AgentRuntimeDescriptor[]>((resolve) => { deliver = resolve; });
      throw new Error(`unexpected request: ${url}`);
    });
    await act(async () => { root.render(<Probe hook={hook} />); });
    await settle();
    expect(asked().filter((url) => url === "/api/agent-runtimes?models=codex")).toHaveLength(1);
    expect(agent.codexModelsLoading).toBe(true);
    // 备用列表里没有它，也不能拿备用列表里的模型顶替：发出去的还是设置里存的那个。
    expect([agent.runtimeId, agent.model]).toEqual(["codex", "saved-model"]);
    await act(async () => { deliver([runtime("codex", true, ["other-a", "saved-model"]), runtime("pi", true, [])]); });
    await settle();
    expect(agent.codexModelsLoading).toBe(false);
    expect(agent.codexModels.map((entry) => entry.id)).toEqual(["other-a", "saved-model"]);
    expect(agent.model).toBe("saved-model");
  });

  it("still sends the saved model when the list never comes back", async () => {
    mocks.api.mockImplementation(async (url: string) => {
      if (url === "/api/agent-settings") return settings("codex");
      if (url === "/api/agent-runtimes") return bareCatalog();
      if (url === "/api/agent-provider-presets") return providers;
      if (url === "/api/agent-runtimes?models=codex") return [runtime("codex", false, []), runtime("pi", true, [])];
      throw new Error(`unexpected request: ${url}`);
    });
    await act(async () => { root.render(<Probe hook={hook} />); });
    await settle();
    expect(agent.codexRuntime.available).toBe(false);
    expect(agent.codexModelsLoading).toBe(false);
    expect(agent.model).toBe("saved-model");
  });

  it("moves to the first model of the real list when the saved one has been retired, as it did before", async () => {
    mocks.api.mockImplementation(async (url: string) => {
      if (url === "/api/agent-settings") return settings("codex");
      if (url === "/api/agent-runtimes") return bareCatalog();
      if (url === "/api/agent-provider-presets") return providers;
      if (url === "/api/agent-runtimes?models=codex") return [runtime("codex", true, ["other-a", "other-b"]), runtime("pi", true, [])];
      throw new Error(`unexpected request: ${url}`);
    });
    await act(async () => { root.render(<Probe hook={hook} />); });
    await settle();
    expect([agent.runtimeId, agent.model]).toEqual(["codex", "other-a"]);
  });

  it("asks for the model list when the person switches to Codex in these settings", async () => {
    mocks.api.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/agent-settings") return init?.method === "PUT" ? settings("codex") : settings("pi");
      if (url === "/api/agent-runtimes") return bareCatalog();
      if (url === "/api/agent-provider-presets") return providers;
      if (url === "/api/agent-runtimes?models=codex") return [runtime("codex", true, ["saved-model"]), runtime("pi", true, [])];
      throw new Error(`unexpected request: ${url}`);
    });
    await act(async () => { root.render(<Probe hook={hook} />); });
    await settle();
    expect(asked().some((url) => url.includes("models="))).toBe(false);
    await act(async () => { agent.selectRuntime("codex"); });
    await settle();
    expect(asked().filter((url) => url === "/api/agent-runtimes?models=codex")).toHaveLength(1);
    expect(agent.codexModels.map((entry) => entry.id)).toEqual(["saved-model"]);
    expect([agent.runtimeId, agent.model]).toEqual(["codex", "saved-model"]);
  });
});
