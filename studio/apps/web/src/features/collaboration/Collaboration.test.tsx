import { act, createRef, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentRuntimeEvent, WikiRun } from "@the-way-here/shared";
import { applyAppearance } from "../../shared/appearance";
import { AgentComposerSettings, AiConfiguration, type AgentSettingsController } from "./AgentSettings";
import { AiConfiguration as BookAiConfiguration } from "./BookAgentSettings";
import { AgentDock, ContextualRunPanel, useAutoSubmission, type PagedThread } from "./Collaboration";
import type { AgentAutoSubmission, AgentContext } from "./model";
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

// 对话里的模型按钮两种外观各用一套面板：默认外观是 main 的对话框，手记是活页纸。
// 手记外观下跑：存下来的偏好给 useAppearance() 看，<html> 上的投影给翻译看；afterEach 还原。
function showAsBook() {
  const store = new Map<string, string>([["desktop.appearance", "book"]]);
  vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); }, removeItem: (key: string) => { store.delete(key); }, clear: () => store.clear(), key: () => null, get length() { return store.size; } });
  vi.stubGlobal("document", { documentElement: { dataset: {} }, querySelector: () => null });
  applyAppearance("book");
}
afterEach(() => { vi.unstubAllGlobals(); });

describe("shared conversation model settings", () => {
  const statuses = ["completed", "running", "failed", "interrupted", "validating"] as const;
  const replyPanel = () => renderToStaticMarkup(<MemoryRouter><ContextualRunPanel agent={agent} runId="demo-run" revision={0} runList={[]} onRunId={() => {}} onNew={() => {}} onClose={() => {}} /></MemoryRouter>);
  it.each(statuses)("keeps model settings in the reply composer when %s", (status) => {
    mocks.useApi.mockReturnValue({ data: fixture(status), loading: false });
    const html = replyPanel();
    expect(html).toContain('aria-label="AI 设置"');
    expect(html).toContain('context-reply-ai-demo-run-codex-model');
    expect(html).toContain('context-reply-ai-demo-run-codex-effort');
  });
  it.each(statuses)("keeps the notebook's sheet in the reply composer when %s", (status) => {
    showAsBook();
    mocks.useApi.mockReturnValue({ data: fixture(status), loading: false });
    const html = replyPanel();
    expect(html).toContain('aria-label="AI 设置"');
    expect(html).not.toContain('context-reply-ai-demo-run-codex-model');
  });
  it("offers model and depth inside the notebook's conversation, with the next-turn notice", () => {
    showAsBook();
    const html = renderToStaticMarkup(<BookAiConfiguration id="demo-run" agent={agent} runtimeId="codex" />);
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
    expect(html).toContain('new-chat-codex-model');
    expect(html).not.toContain('role="radio" disabled');
  });
  it("offers the notebook's sheet for new chats without a runtime restriction", () => {
    showAsBook();
    const sheet = renderToStaticMarkup(<BookAiConfiguration id="new-chat" agent={agent} />);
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

// 这里没有 DOM 测试环境。树只渲染 null 时 React 只读这几个字段（同 use-api.test.tsx）。
const body = { tagName: "BODY", nodeType: 1 };
class Element {}
const browser = { event: undefined, HTMLIFrameElement: Element, HTMLInputElement: Element, HTMLTextAreaElement: Element, document: { body, activeElement: body } };
const container = { nodeType: 1, tagName: "DIV", ownerDocument: { body, defaultView: browser, addEventListener: () => undefined }, addEventListener: () => undefined };
const send = vi.fn();
let auto: ReturnType<typeof useAutoSubmission>;
function Probe({ page, waiting }: { page: string; waiting: boolean }) {
  const value = useAutoSubmission(page, waiting, send);
  useEffect(() => { auto = value; });
  return null;
}
let root: ReturnType<typeof createRoot>;
const render = (page: string, waiting: boolean) => act(async () => { root.render(<Probe page={page} waiting={waiting} />); });
const park = (submission: AgentAutoSubmission | undefined, page: string) => act(async () => { auto.park(submission, page); });
const letter = (prompt: string): AgentAutoSubmission => ({ prompt, displayPrompt: prompt, mode: "read" });

describe("a request that brings the words to send by itself", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("window", browser);
    vi.stubGlobal("document", browser.document);
    send.mockReset();
    root = createRoot(container as unknown as HTMLElement);
  });
  afterEach(async () => {
    await act(async () => { root.unmount(); });
    vi.unstubAllGlobals();
  });
  const page = "surface:值得聊聊:这次移动对你意味着什么？";

  it("is sent although the panel already sat in its writing state, so nothing else changes after it arrives", async () => {
    await render(page, false);
    await park(letter("生成一封回信"), page);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(letter("生成一封回信"));
    await render(page, false);
    await render(page, false);
    expect(send).toHaveBeenCalledTimes(1);
    expect(auto.current).toBeUndefined();
  });

  it("waits for what is in the way, and is still the pending one meanwhile", async () => {
    await render(page, true);
    await park(letter("生成一封回信"), page);
    expect(send).not.toHaveBeenCalled();
    expect(auto.current).toEqual(letter("生成一封回信"));
    await render(page, false);
    expect(send).toHaveBeenCalledTimes(1);
    expect(auto.current).toBeUndefined();
  });

  it("is forgotten once the reader is on another page, also when they come back", async () => {
    await render(page, true);
    await park(letter("生成一封回信"), page);
    await render("surface:生活记录:", false);
    expect(send).not.toHaveBeenCalled();
    expect(auto.current).toBeUndefined();
    await render(page, false);
    expect(send).not.toHaveBeenCalled();
  });

  it("gives way to the next request when that one brings nothing to send", async () => {
    await render(page, true);
    await park(letter("生成一封回信"), page);
    await park(undefined, page);
    await render(page, false);
    expect(send).not.toHaveBeenCalled();
  });

  it("is cancelled when the reader starts over", async () => {
    await render(page, true);
    await park(letter("生成一封回信"), page);
    await act(async () => { auto.drop(); });
    await render(page, false);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("where the words are written", () => {
  const voice = (children: ReactNode) => <VoiceInputContext.Provider value={() => <button className="voice-input-button" aria-label="语音说一段" />}>{children}</VoiceInputContext.Provider>;
  const panel = (extra: { paged?: PagedThread; lined?: boolean }) => renderToStaticMarkup(voice(<MemoryRouter><ContextualRunPanel agent={agent} runId="demo-run" revision={0} runList={[]} onRunId={() => {}} onNew={() => {}} onClose={() => {}} {...extra} /></MemoryRouter>));
  const line = (html: string) => html.indexOf('class="agent-composer-line"');
  const toolbar = (html: string) => html.slice(html.indexOf('class="agent-composer-toolbar"'));

  it("puts the words and the send button on one line, with mode, model and microphone underneath", () => {
    mocks.useApi.mockReturnValue({ data: fixture("completed"), loading: false });
    const html = panel({ lined: true });
    const start = line(html);
    expect(start).toBeGreaterThan(-1);
    const words = html.indexOf("<textarea", start);
    const sendButton = html.indexOf('class="context-agent-send"', start);
    const toolbarStart = html.indexOf('class="agent-composer-toolbar"', start);
    expect(words).toBeGreaterThan(start);
    expect(sendButton).toBeGreaterThan(words);
    expect(sendButton).toBeLessThan(toolbarStart);
    const rest = toolbar(html);
    expect(rest.indexOf('class="agent-mode-picker"')).toBeGreaterThan(-1);
    expect(rest.indexOf('class="agent-mode-picker"')).toBeLessThan(rest.indexOf('class="agent-settings-trigger'));
    expect(rest.indexOf('class="agent-settings-trigger')).toBeLessThan(rest.indexOf('class="voice-input-button"'));
    expect(rest).not.toContain('class="context-agent-send');
  });

  it("leaves the floating panel as it was: words above, send at the right end of the row underneath", () => {
    mocks.useApi.mockReturnValue({ data: fixture("completed"), loading: false });
    const html = panel({});
    expect(line(html)).toBe(-1);
    const rest = toolbar(html);
    expect(rest.indexOf('class="voice-input-button"')).toBeLessThan(rest.indexOf('class="context-agent-send"'));
  });

  it("lays the conversation into the columns the page handed over, with what the page puts below after them", () => {
    mocks.useApi.mockReturnValue({ data: { ...fixture("completed"), result: { finalAnswer: "可以整理成日记。" } as WikiRun["result"] }, loading: false });
    const html = panel({ paged: { columns: [createRef<HTMLDivElement>(), createRef<HTMLDivElement>()], below: <span className="below-the-thread" /> } });
    const start = html.indexOf('class="pgs tk"><div class="cols">');
    const end = html.indexOf('class="below-the-thread"');
    expect(start).toBeGreaterThan(-1);
    expect(html.indexOf("接着聊", start)).toBeGreaterThan(start);
    expect(html.indexOf('class="context-run-answer', start)).toBeGreaterThan(start);
    expect(html.indexOf('class="context-run-answer', start)).toBeLessThan(end);
    expect(html.indexOf('class="agent-topic-strip"')).toBeGreaterThan(end);
  });

  it("leaves the floating panel's conversation flat", () => {
    mocks.useApi.mockReturnValue({ data: { ...fixture("completed"), result: { finalAnswer: "可以整理成日记。" } as WikiRun["result"] }, loading: false });
    const html = panel({});
    expect(html).not.toContain('class="pgs');
    expect(html.indexOf('class="agent-topic-strip"')).toBeLessThan(html.indexOf('class="context-run-body"'));
  });

  const dock = (embedded: boolean) => {
    const data: Record<string, unknown> = { "/api/vault": { knowledgeBaseId: "demo", name: "demo", agentAvailable: true } };
    mocks.useApi.mockImplementation(((path: string) => ({ data: data[path], loading: false, error: undefined })) as unknown as typeof mocks.useApi);
    const context: AgentContext = { scope: "值得聊聊", title: "这次移动对你意味着什么？", suggestions: [] };
    return renderToStaticMarkup(voice(<MemoryRouter><AgentDock revision={0} context={context} composePlaceholder="接着写……" embedded={embedded} /></MemoryRouter>));
  };

  it("gives the first words of a topic the same line inside the page", () => {
    const html = dock(true);
    const start = line(html);
    expect(start).toBeGreaterThan(-1);
    const words = html.indexOf("<textarea", start);
    const sendButton = html.indexOf('class="context-agent-send"', start);
    expect(words).toBeGreaterThan(start);
    expect(sendButton).toBeGreaterThan(words);
    expect(sendButton).toBeLessThan(html.indexOf('class="agent-composer-toolbar"', start));
    const rest = toolbar(html);
    expect(rest).toContain('class="agent-settings-trigger');
    expect(rest).toContain('class="voice-input-button"');
    expect(rest).not.toContain('class="context-agent-send');
  });

  it("keeps the floating panel's first words above the row that ends with send", () => {
    const html = dock(false);
    expect(line(html)).toBe(-1);
    const rest = toolbar(html);
    expect(rest.indexOf('class="voice-input-button"')).toBeGreaterThan(-1);
    expect(rest.indexOf('class="voice-input-button"')).toBeLessThan(rest.indexOf('class="context-agent-send"'));
  });
});
