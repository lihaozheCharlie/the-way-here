import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { AgentRuntimeEvent, WikiRun } from "@the-way-here/shared";
import { AgentComposerSettings, AiConfiguration, type AgentSettingsController } from "./AgentSettings";
import { ContextualRunPanel } from "./Collaboration";
import { VoiceInputContext } from "../../shared/voice-input";

const mocks = vi.hoisted(() => ({ useApi: vi.fn() }));
vi.mock("../../shared/use-api", () => ({ useApi: mocks.useApi }));
const agent = {
  draft: { runtimeId: "codex", codex: { model: "demo-model", effort: "high" }, thirdParty: { providerId: "demo", model: "demo-model", effort: "high", apiKeyConfiguredProviders: [] } },
  runtimeId: "codex", model: "demo-model", effort: "high",
  codexModels: [{ id: "demo-model", displayName: "Demo model" }],
  codexEfforts: ["low", "high"], codexRuntime: { available: true },
  configuredApiKey: false, loading: false, saving: false, dirty: false,
} as unknown as AgentSettingsController;

function fixture(status: WikiRun["status"], outputTarget?: WikiRun["outputTarget"]): WikiRun {
  return { id: "demo-run", knowledgeBaseId: "demo", mode: "auto", runtimeId: "codex", status,
    title: "匿名对话", prompt: "接着聊", createdAt: "2026-09-21T00:00:00Z", events: [], approvals: [], changes: [], outputTarget,
  } as unknown as WikiRun;
}

function activityEvents(...payloads: AgentRuntimeEvent[]): WikiRun["events"] {
  return payloads.map((payload, index) => ({ id: String(index), kind: "agent", at: "2026-09-21T00:00:00Z", payload }));
}

describe("shared conversation model settings", () => {
  it.each(["completed", "running", "failed", "interrupted", "validating"] as const)("keeps model settings in the reply composer when %s", (status) => {
    mocks.useApi.mockReturnValue({ data: fixture(status), loading: false });
    const html = renderToStaticMarkup(<MemoryRouter><ContextualRunPanel agent={agent} runId="demo-run" revision={0} runList={[]} onRunId={() => {}} onNew={() => {}} onClose={() => {}} /></MemoryRouter>);
    expect(html).toContain('aria-label="AI 设置"');
  });
  // 对话进行中只允许当前这一种运行方式；改模型和深度从下一轮才生效。
  it("offers model and depth inside the conversation, with the next-turn notice", () => {
    const html = renderToStaticMarkup(<AiConfiguration id="demo-run" agent={agent} runtimeId="codex" />);
    expect(html).toContain('aria-label="选择 Agent 运行方式"');
    expect(html).toContain('aria-label="思考深度"');
    expect(html).toContain("调整从下一轮生效");
    expect(html).toContain('role="radio" disabled');
  });
  it("also exposes settings during source dialogue", () => {
    mocks.useApi.mockReturnValue({ data: fixture("completed", { kind: "journey-report", importId: "demo", storedPath: "demo/report.md", label: "匿名旅程" }), loading: false });
    const html = renderToStaticMarkup(<MemoryRouter><ContextualRunPanel agent={agent} runId="demo-run" revision={0} runList={[]} onRunId={() => {}} onNew={() => {}} onClose={() => {}} /></MemoryRouter>);
    expect(html).toContain('aria-label="AI 设置"');
  });
  it("shows a compact working state without task details", () => {
    mocks.useApi.mockReturnValue({ data: fixture("running"), loading: false });
    const html = renderToStaticMarkup(<MemoryRouter><ContextualRunPanel agent={agent} runId="demo-run" revision={0} runList={[]} onRunId={() => {}} onNew={() => {}} onClose={() => {}} /></MemoryRouter>);
    expect(html).toContain("正在思考");
    expect(html).not.toContain("你可以继续补充，我会接着处理。");
    expect(html).not.toContain("任务详情");
    expect(html).not.toContain("正在沿着你的来路慢慢梳理");
  });
  it("shows commentary and the unfinished command when reopening a running conversation", () => {
    const running = {
      ...fixture("running"),
      events: activityEvents(
        { type: "assistant.message", text: "我先确认来源。", final: false },
        { type: "tool.started", callId: "command", toolName: "command", summary: "unlisted command text" },
        { type: "tool.started", callId: "other", toolName: "read_file" },
        { type: "tool.completed", callId: "other", toolName: "read_file", success: true },
      ),
    };
    mocks.useApi.mockReturnValue({ data: running, loading: false });
    const html = renderToStaticMarkup(<MemoryRouter><ContextualRunPanel agent={agent} runId={running.id} revision={0} runList={[]} onRunId={() => {}} onNew={() => {}} onClose={() => {}} /></MemoryRouter>);
    expect(html).toContain('class="context-run-commentary"');
    expect(html.indexOf("我先确认来源。")).toBeLessThan(html.indexOf("正在运行命令"));
    expect(html).not.toContain("unlisted command text");
    expect(html).not.toContain('class="context-run-answer');
  });
  it("folds process notes away from the answer when the run completes, including Pi's final echo", () => {
    const completed = {
      ...fixture("completed"),
      runtimeId: "pi" as const,
      events: activityEvents(
        { type: "assistant.message", text: "我先确认来源。", final: false },
        { type: "assistant.message", text: "这是最终答复。", final: false },
        { type: "assistant.message", text: "这是最终答复。", final: true },
      ),
    };
    mocks.useApi.mockReturnValue({ data: completed, loading: false });
    const html = renderToStaticMarkup(<MemoryRouter><ContextualRunPanel agent={agent} runId={completed.id} revision={0} runList={[]} onRunId={() => {}} onNew={() => {}} onClose={() => {}} /></MemoryRouter>);
    expect(html).toContain('<details class="context-run-process">');
    expect(html).toContain('<article class="context-run-answer"><p>这是最终答复。</p>');
    expect(html.match(/这是最终答复。/g)).toHaveLength(1);
    expect(html).not.toContain('class="context-run-progress"');
  });
  it("uses the same settings control for new chats without a runtime restriction", () => {
    const html = renderToStaticMarkup(<MemoryRouter><AgentComposerSettings id="new-chat" agent={agent} /></MemoryRouter>);
    expect(html).toContain('aria-label="AI 设置"');
    const sheet = renderToStaticMarkup(<AiConfiguration id="new-chat" agent={agent} />);
    expect(sheet).toContain('aria-label="选择 Agent 运行方式"');
    expect(sheet).not.toContain('role="radio" disabled');
  });
  it("keeps model settings compact and hides the saved key editor until requested", () => {
    const thirdParty = {
      ...agent,
      draft: { runtimeId: "pi", codex: { model: "demo-model", effort: "high" }, thirdParty: { providerId: "demo", model: "demo-model", effort: "high", apiKeyConfiguredProviders: ["demo"] } },
      providers: [{ id: "demo", displayName: "Demo", description: "Demo API", models: [{ id: "demo-model", displayName: "Demo model", supportedReasoningEfforts: ["high"], defaultReasoningEffort: "high" }] }],
      selectedProvider: { id: "demo", displayName: "Demo", models: [{ id: "demo-model", displayName: "Demo model" }] },
      selectedThirdPartyModel: { id: "demo-model", displayName: "Demo model" },
      thirdPartyEfforts: ["high"], configuredApiKey: true, apiKey: "",
    } as unknown as AgentSettingsController;
    const html = renderToStaticMarkup(<AiConfiguration id="demo-settings" agent={thirdParty} />);
    expect(html).toContain("Demo API Key");
    expect(html).toContain("更换");
    expect(html).not.toContain("连接你的 AI 服务");
    expect(html).not.toContain("已安全保存，留空保持不变");
    expect(html).not.toContain('id="demo-settings-api-key"');
    expect(html).not.toContain("应用到所有入口");
  });
  it("keeps the build action available after a conversation starts and offers all four modes", () => {
    mocks.useApi.mockReturnValue({ data: fixture("completed"), loading: false });
    const html = renderToStaticMarkup(<MemoryRouter><ContextualRunPanel agent={agent} runId="demo-run" revision={0} runList={[]} onRunId={() => {}} onNew={() => {}} onClose={() => {}} /></MemoryRouter>);
    expect(html).toContain('aria-label="将对话收入 Wiki"');
    expect(html).toContain('class="agent-wiki-build-button is-ready"');
    expect(html).toContain('class="agent-wiki-build-tooltip" role="tooltip">将对话收入 Wiki</span>');
    expect(html).toContain("聊天模式");
    expect(html).toContain("Wiki 只读模式");
    expect(html).toContain("Wiki 写入模式");
    expect(html.slice(html.indexOf('class="agent-mode-picker"'), html.indexOf('class="agent-composer-toolbar-right"'))).not.toContain("<select");
    expect(html).toContain("开始后台构建");
  });
  it.each([
    ["running", "demo-run", "is-building"],
    ["completed", "demo-run", "is-done"],
    ["failed", "demo-run", "is-ready"],
    ["completed", "another-chat", "is-ready"],
  ] as const)("restores a %s build for %s when reopening a conversation", (status, sourceId, buttonState) => {
    const chat: WikiRun = {
      ...fixture("completed"),
      result: { finalAnswer: "可以整理成日记。" } as WikiRun["result"],
      wikiSuggestion: { summary: "已确定的行程" },
    };
    const build = { ...fixture(status), id: "demo-build", mode: "write" as const, conversationBuildRunIds: [sourceId] };
    mocks.useApi.mockReturnValue({ data: chat, loading: false });
    const html = renderToStaticMarkup(<MemoryRouter><ContextualRunPanel agent={agent} runId={chat.id} revision={0} runList={[chat, build]} onRunId={() => {}} onNew={() => {}} onClose={() => {}} /></MemoryRouter>);
    expect(html).toContain(`class="agent-wiki-build-button ${buttonState}"`);
    expect(html).not.toContain("这段对话可以留到 Wiki");
  });
  it("keeps a persisted partial answer and offers recovery after a stop", () => {
    mocks.useApi.mockReturnValue({ data: { ...fixture("interrupted"), liveDraft: { messageId: "partial", text: "已收到的半句" } }, loading: false });
    const html = renderToStaticMarkup(<MemoryRouter><ContextualRunPanel agent={agent} runId="demo-run" revision={0} runList={[]} onRunId={() => {}} onNew={() => {}} onClose={() => {}} /></MemoryRouter>);
    expect(html).toContain("已收到的半句");
    expect(html).toContain("继续生成");
    expect(html).toContain("重新回答");
  });

  it("does not render a stale run while switching conversations", () => {
    mocks.useApi.mockReturnValue({ data: fixture("completed"), loading: false });
    const html = renderToStaticMarkup(<MemoryRouter><ContextualRunPanel agent={agent} runId="other-run" revision={0} runList={[]} onRunId={() => {}} onNew={() => {}} onClose={() => {}} /></MemoryRouter>);
    expect(html).toContain("正在接入知识上下文");
    expect(html).not.toContain("context-user-message");
  });

  it("places voice between model selection and send", () => {
    mocks.useApi.mockReturnValue({ data: fixture("completed"), loading: false });
    const html = renderToStaticMarkup(<MemoryRouter><VoiceInputContext.Provider value={() => <button className="voice-input-button" aria-label="语音说一段" />}><ContextualRunPanel agent={agent} runId="demo-run" revision={0} runList={[]} onRunId={() => {}} onNew={() => {}} onClose={() => {}} /></VoiceInputContext.Provider></MemoryRouter>);
    const toolbar = html.slice(html.indexOf('class="agent-composer-toolbar"'));
    expect(toolbar.indexOf('class="agent-settings-trigger is-model-chip"')).toBeLessThan(toolbar.indexOf('class="voice-input-button"'));
    expect(toolbar.indexOf('class="voice-input-button"')).toBeLessThan(toolbar.indexOf('class="context-agent-send"'));
  });
});
