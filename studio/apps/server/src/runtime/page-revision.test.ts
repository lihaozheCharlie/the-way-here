import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { FastifyBaseLogger } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentQuote, AgentRuntimeEvent, WikiRun } from "@the-way-here/shared";
import { stateRootForVault } from "@the-way-here/run-manager";
import type { AgentRuntimeProvider, AgentRuntimeEnvelope, StartAgentExecution } from "./agent-runtime/types.js";
import { KnowledgeRuntime } from "./knowledge-runtime.js";
import { RunCoordinator } from "./run-coordinator.js";
import { RunRequestError } from "../services/run-request.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

async function fixture() {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "twh-page-revision-")));
  await writeFile(path.join(root, "the-way-here.config.yaml"), "version: 3\ndefaultKnowledgeBase: demo\nknowledgeBases:\n  demo:\n    paths:\n      wiki: demo/wiki\n      sources: demo/sources\nvalidation:\n  commands: []\n");
  await mkdir(path.join(root, "demo/wiki"), { recursive: true });
  await writeFile(path.join(root, "demo/wiki/早年的线.md"), "# 早年的线\n\n## 核心判断\n\n先把事做完。\n");
  await writeFile(path.join(root, "demo/wiki/后来的线.md"), "# 后来的线\n\n## 核心判断\n\n慢慢来。\n");
  const knowledge = await KnowledgeRuntime.create(root, "demo");
  let listener!: (event: AgentRuntimeEnvelope) => void;
  let sequence = 0;
  const runtime = {
    start: vi.fn(async (input: StartAgentExecution) => ({ runtimeId: "codex" as const, sessionId: input.sessionId || `session-${++sequence}`, turnId: `turn-${sequence}` })),
    deleteSession: vi.fn(async () => undefined),
  };
  const provider = {
    subscribe: (callback: typeof listener) => { listener = callback; return () => undefined; },
    resolve: vi.fn(async () => ({ runtimeId: "codex", runtime, model: { id: "test-model", inputModalities: ["text"] }, effort: "high" })),
    require: vi.fn(() => runtime),
    close: vi.fn(),
  } as unknown as AgentRuntimeProvider;
  const coordinator = new RunCoordinator(knowledge, provider, { error: vi.fn(), warn: vi.fn() } as unknown as FastifyBaseLogger);
  const emit = (run: WikiRun, event: AgentRuntimeEvent) => listener({ ref: { runtimeId: run.runtimeId!, sessionId: run.runtimeSessionId!, turnId: run.runtimeTurnId! }, event });
  cleanups.push(async () => { coordinator.close(); await knowledge.close(); await rm(root, { recursive: true, force: true }); await rm(stateRootForVault(root), { recursive: true, force: true }); });
  return { coordinator, emit, runtime, knowledge };
}

const quoteFor = (pageId: string, title: string, content = "【这一句判断】先把事做完。"): AgentQuote => ({
  kind: "line", pageId, crumb: `理解自己 › ${title}`, title, content, excerpt: "先把事做完。", segments: [{ key: "take", kind: "take", label: "这一句判断", text: "先把事做完。" }],
});

describe("conversations about one quoted block", () => {
  it("runs read-only with the quote in the background and the revision target recorded", async () => {
    const { coordinator, runtime, knowledge } = await fixture();
    const early = knowledge.index.list().find((page) => page.title === "早年的线")!;
    const quote = quoteFor(early.id, "早年的线");
    const run = await coordinator.start({ mode: "read", knowledgeBaseId: "demo", prompt: "用户请求", contextPageId: early.id, contextQuote: quote, outputTarget: { kind: "page-revision", pageId: early.id, label: "早年的线" } });
    const input = runtime.start.mock.calls[0]![0];
    expect(input).toMatchObject({ strictReadOnly: true, mode: "read" });
    expect(input.prompt).toContain("用户请求");
    expect(input.prompt).toContain("这段对话带着用户正在读的一块内容");
    expect(input.prompt).toContain("<page-revision>");
    const stored = await coordinator.get(run.id);
    expect(stored?.contextQuote).toEqual(quote);
    expect(stored?.outputTarget).toEqual({ kind: "page-revision", pageId: early.id, label: "早年的线" });
  });

  it("refuses a revision proposal that is not read-only or whose quote does not match its page", async () => {
    const { coordinator, knowledge } = await fixture();
    const early = knowledge.index.list().find((page) => page.title === "早年的线")!;
    const other = knowledge.index.list().find((page) => page.title === "后来的线")!;
    await expect(coordinator.start({ mode: "write", knowledgeBaseId: "demo", prompt: "改一下", contextPageId: early.id, outputTarget: { kind: "page-revision", pageId: early.id, label: "早年的线" } })).rejects.toMatchObject({ statusCode: 400, message: "改写提议的对话必须保持只读，采纳前不写入任何文件" });
    await expect(coordinator.start({ mode: "read", knowledgeBaseId: "demo", prompt: "改一下", contextPageId: early.id, contextQuote: quoteFor(other.id, "后来的线"), outputTarget: { kind: "page-revision", pageId: early.id, label: "早年的线" } })).rejects.toMatchObject({ statusCode: 400 });
    await expect(coordinator.start({ mode: "read", knowledgeBaseId: "demo", prompt: "改一下", contextPageId: early.id, contextQuote: { ...quoteFor(early.id, "早年的线"), kind: "page" }, outputTarget: { kind: "page-revision", pageId: early.id, label: "早年的线" } })).rejects.toMatchObject({ statusCode: 400, message: "对话引用无效" });
  });

  it("keeps the quote and read-only target on follow-ups and does not allow switching blocks mid-conversation", async () => {
    const { coordinator, emit, runtime, knowledge } = await fixture();
    const early = knowledge.index.list().find((page) => page.title === "早年的线")!;
    const later = knowledge.index.list().find((page) => page.title === "后来的线")!;
    const quote = quoteFor(early.id, "早年的线");
    const first = await coordinator.start({ mode: "read", knowledgeBaseId: "demo", prompt: "用户请求", contextPageId: early.id, contextQuote: quote, outputTarget: { kind: "page-revision", pageId: early.id, label: "早年的线" } });
    emit(first, { type: "turn.completed", outcome: "completed", finalAnswer: "可以聊聊。" });
    await vi.waitFor(async () => expect((await coordinator.get(first.id))?.status).toBe("completed"));
    const next = await coordinator.start({ mode: "read", knowledgeBaseId: "demo", prompt: "继续问", sessionId: first.runtimeSessionId });
    expect(next.contextQuote).toEqual(quote);
    expect(next.outputTarget).toEqual({ kind: "page-revision", pageId: early.id, label: "早年的线" });
    expect(runtime.start.mock.calls[1]![0]).toMatchObject({ strictReadOnly: true, mode: "read" });
    await expect(coordinator.start({ mode: "read", knowledgeBaseId: "demo", prompt: "换一条", sessionId: first.runtimeSessionId, contextPageId: later.id, contextQuote: quoteFor(later.id, "后来的线") })).rejects.toMatchObject({ statusCode: 400, message: "同一段对话不能换成另一块内容，请新开话题" });
  });
});

describe("continuing a correction conversation", () => {
  it("bases the next letter correction on the previous adopted correction in the same conversation", async () => {
    const { coordinator, emit, knowledge } = await fixture();
    const early = knowledge.index.list().find((page) => page.title === "早年的线")!;
    const target = { kind: "page-revision" as const, pageId: early.id, label: "早年的线", baseVersionId: "original" };
    const marker = (original: string, revised: string) => `<page-revision>${JSON.stringify({ edits: [{ original, revised }] })}</page-revision>`;
    const first = await coordinator.start({ mode: "read", knowledgeBaseId: "demo", prompt: "用户请求", contextPageId: early.id, contextQuote: quoteFor(early.id, "早年的线"), outputTarget: target });
    emit(first, { type: "turn.completed", outcome: "completed", finalAnswer: marker("先把事做完。", "先把手上的事做完。") });
    await vi.waitFor(async () => expect((await coordinator.get(first.id))?.status).toBe("completed"));
    await coordinator.decideRevision(first.id, "adopted");

    const second = await coordinator.start({ mode: "read", knowledgeBaseId: "demo", prompt: "还有一处", sessionId: first.runtimeSessionId });
    expect(second.outputTarget).toEqual({ ...target, baseVersionId: first.id });
    emit(second, { type: "turn.completed", outcome: "completed", finalAnswer: marker("慢慢来。", "慢慢走，也能到。") });
    await vi.waitFor(async () => expect((await coordinator.get(second.id))?.status).toBe("completed"));
    await coordinator.decideRevision(second.id, "adopted");

    const third = await coordinator.start({ mode: "read", knowledgeBaseId: "demo", prompt: "再一处", sessionId: first.runtimeSessionId });
    expect(third.outputTarget).toEqual({ ...target, baseVersionId: second.id });
  });

  it("keeps the same base after a kept correction and for ordinary page corrections", async () => {
    const { coordinator, emit, knowledge } = await fixture();
    const early = knowledge.index.list().find((page) => page.title === "早年的线")!;
    const target = { kind: "page-revision" as const, pageId: early.id, label: "早年的线", baseVersionId: "original" };
    const first = await coordinator.start({ mode: "read", knowledgeBaseId: "demo", prompt: "用户请求", contextPageId: early.id, contextQuote: quoteFor(early.id, "早年的线"), outputTarget: target });
    emit(first, { type: "turn.completed", outcome: "completed", finalAnswer: `<page-revision>${JSON.stringify({ edits: [{ original: "先把事做完。", revised: "先把手上的事做完。" }] })}</page-revision>` });
    await vi.waitFor(async () => expect((await coordinator.get(first.id))?.status).toBe("completed"));
    await coordinator.decideRevision(first.id, "kept");
    const keptNext = await coordinator.start({ mode: "read", knowledgeBaseId: "demo", prompt: "继续", sessionId: first.runtimeSessionId });
    expect(keptNext.outputTarget).toEqual(target);

    const pageTarget = { kind: "page-revision" as const, pageId: early.id, label: "早年的线" };
    const pageRun = await coordinator.start({ mode: "read", knowledgeBaseId: "demo", prompt: "用户请求", contextPageId: early.id, contextQuote: quoteFor(early.id, "早年的线"), outputTarget: pageTarget });
    emit(pageRun, { type: "turn.completed", outcome: "completed", finalAnswer: `<page-revision>${JSON.stringify({ edits: [{ original: "先把事做完。", revised: "先把手上的事做完。" }] })}</page-revision>` });
    await vi.waitFor(async () => expect((await coordinator.get(pageRun.id))?.status).toBe("completed"));
    await coordinator.decideRevision(pageRun.id, "adopted");
    const pageNext = await coordinator.start({ mode: "read", knowledgeBaseId: "demo", prompt: "继续", sessionId: pageRun.runtimeSessionId });
    expect(pageNext.outputTarget).toEqual(pageTarget);
  });
});

describe("revision decisions", () => {
  it("records adopted, kept and undone decisions on the proposal's run", async () => {
    const { coordinator, emit, knowledge } = await fixture();
    const early = knowledge.index.list().find((page) => page.title === "早年的线")!;
    const run = await coordinator.start({ mode: "read", knowledgeBaseId: "demo", prompt: "用户请求", contextPageId: early.id, contextQuote: quoteFor(early.id, "早年的线"), outputTarget: { kind: "page-revision", pageId: early.id, label: "早年的线" } });
    emit(run, { type: "turn.completed", outcome: "completed", finalAnswer: "<page-revision>{\"edits\":[{\"original\":\"先把事做完。\",\"revised\":\"先把手上的事做完。\"}]}</page-revision>" });
    await vi.waitFor(async () => expect((await coordinator.get(run.id))?.status).toBe("completed"));

    const adopted = await coordinator.decideRevision(run.id, "adopted");
    expect(adopted.result?.revision?.decision).toBe("adopted");
    expect(adopted.result?.finalAnswer).toContain("<page-revision>");
    await expect(coordinator.decideRevision(run.id, "kept")).resolves.toMatchObject({ result: { revision: { decision: "kept" } } });
    await expect(coordinator.decideRevision(run.id, "undone")).resolves.toMatchObject({ result: { revision: { decision: "undone" } } });
    await expect(coordinator.decideRevision(run.id, "maybe")).rejects.toMatchObject({ statusCode: 400 });
  });

  it("refuses a decision on ordinary conversations or while the reply is still running", async () => {
    const { coordinator, knowledge } = await fixture();
    const early = knowledge.index.list().find((page) => page.title === "早年的线")!;
    const ordinary = await coordinator.start({ mode: "read", knowledgeBaseId: "demo", prompt: "随便聊聊" });
    await expect(coordinator.decideRevision(ordinary.id, "adopted")).rejects.toMatchObject({ statusCode: 400 });
    await expect(coordinator.decideRevision("missing", "adopted")).rejects.toBeInstanceOf(RunRequestError);
    const active = await coordinator.start({ mode: "read", knowledgeBaseId: "demo", prompt: "用户请求", contextPageId: early.id, contextQuote: quoteFor(early.id, "早年的线"), outputTarget: { kind: "page-revision", pageId: early.id, label: "早年的线" } });
    await expect(coordinator.decideRevision(active.id, "adopted")).rejects.toMatchObject({ statusCode: 409, message: "等这一轮回答结束后再决定" });
  });
});
