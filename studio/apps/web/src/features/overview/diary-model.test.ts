import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentGlobalSettings, AgentRuntimeDescriptor } from "@the-way-here/shared";

const mocks = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("../../api", () => ({ api: mocks.api }));

const { diaryModelReady, diaryModelReadyNow } = await import("./diary-model");

const settings = (runtimeId: AgentGlobalSettings["runtimeId"]): AgentGlobalSettings => ({
  runtimeId, codex: { model: "codex-model", effort: "high" }, thirdParty: { providerId: "deepseek", model: "deepseek-model", effort: "high", apiKeyConfigured: false, apiKeyConfiguredProviders: [], ready: false },
});
const runtime = (id: AgentRuntimeDescriptor["id"], available: boolean, models = 1): AgentRuntimeDescriptor => ({
  id, displayName: id, available, reason: available ? undefined : "运行时未启用", models: Array.from({ length: models }, (_, index) => ({ runtimeId: id, id: `${id}-${index}`, displayName: `${id} ${index}`, supportedReasoningEfforts: [] })),
});
const serve = (ready: boolean) => {
  mocks.api.mockImplementation(async (url: string) => url === "/api/agent-settings" ? settings("codex") : ready ? [runtime("codex", true), runtime("pi", false)] : [runtime("codex", false), runtime("pi", false)]);
};

describe("diary model readiness", () => {
  beforeEach(() => { mocks.api.mockReset(); });

  it("lets a run start when the preferred runtime is up with a model", () => {
    expect(diaryModelReady(settings("codex"), [runtime("codex", true), runtime("pi", false)])).toBe(true);
    expect(diaryModelReady(settings("pi"), [runtime("codex", false), runtime("pi", true)])).toBe(true);
  });

  it("stops the run when nothing is configured", () => {
    expect(diaryModelReady(settings("codex"), [runtime("codex", false), runtime("pi", false)])).toBe(false);
  });

  it("follows the server: a ready runtime that is not the chosen one does not count", () => {
    expect(diaryModelReady(settings("codex"), [runtime("codex", false), runtime("pi", true)])).toBe(false);
    expect(diaryModelReady(settings("pi"), [runtime("codex", true), runtime("pi", false)])).toBe(false);
    expect(diaryModelReady(settings("codex"), [runtime("codex", true, 0)])).toBe(false);
    expect(diaryModelReady(settings("codex"), [])).toBe(false);
  });

  it("reads the settings before answering, and nothing else", async () => {
    serve(true);
    expect(await diaryModelReadyNow()).toBe(true);
    expect(mocks.api.mock.calls.map(call => call[0]).sort()).toEqual(["/api/agent-runtimes", "/api/agent-settings"]);
  });

  it("says no when nothing is ready", async () => {
    serve(false);
    expect(await diaryModelReadyNow()).toBe(false);
  });

  it("lets the run decide, as before, when the answer cannot be read", async () => {
    mocks.api.mockImplementation(async () => { throw new Error("没连上"); });
    expect(await diaryModelReadyNow()).toBe(true);
  });
});
