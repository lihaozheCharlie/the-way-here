import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { FastifyBaseLogger } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentRuntimeEvent, VaultConfig, WikiRun } from "@the-way-here/shared";
import { RunStore, SNAPSHOT_RETENTION, stateRootForVault } from "@the-way-here/run-manager";
import type { AgentExecutionRef, AgentRuntimeEnvelope, AgentRuntimeProvider, AgentRecoveryState, StartAgentExecution } from "./agent-runtime/types.js";
import { KnowledgeRuntime } from "./knowledge-runtime.js";
import { RunCoordinator } from "./run-coordinator.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

/** Runs persisted by `store` are what the next coordinator finds on disk, the way an app restart finds them. */
async function fixture() {
  const temp = await realpath(await mkdtemp(path.join(os.tmpdir(), "twh-run-reconcile-")));
  const root = path.join(temp, "workspace");
  const notes = path.join(temp, "notes");
  await mkdir(path.join(root, "demo/wiki"), { recursive: true });
  await mkdir(notes);
  await writeFile(path.join(root, "demo/wiki/回信.md"), "# 原回信\n旧正文");
  await writeFile(path.join(notes, "日记.md"), "原文");
  await writeFile(path.join(root, "the-way-here.config.yaml"), `version: 3
defaultKnowledgeBase: demo
knowledgeBases:
  demo:
    paths: {wiki: demo/wiki, sources: demo/sources}
    sourceConnections: [{id: notes, name: 日记, path: ${JSON.stringify(notes)}, autoBuild: false, aiWritable: true}]
`);
  const knowledge = await KnowledgeRuntime.create(root, "demo");
  const config: VaultConfig = (await knowledge.resolve("demo")).config;
  const store = new RunStore(root);
  const recover = vi.fn(async (_ref: AgentExecutionRef): Promise<AgentRecoveryState> => ({ status: "completed" }));
  let listener!: (event: AgentRuntimeEnvelope) => void;
  let sequence = 0;
  const runtime = {
    start: vi.fn(async (input: StartAgentExecution) => ({ runtimeId: "codex" as const, sessionId: input.sessionId || `session-${++sequence}`, turnId: `turn-${sequence}` })),
    recover,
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
  /** A run as the previous process left it between two steps. */
  const seed = async (status: WikiRun["status"], mode: WikiRun["mode"], options: { turn?: boolean; snapshot?: boolean; suggestionForRunId?: string } = {}) => {
    const run = await store.create("中断的任务", "构建这份记录", mode, "demo", config, {
      ...(options.turn ? { runtimeId: "codex" as const, runtimeSessionId: `session-${++sequence}`, runtimeTurnId: `turn-${sequence}` } : {}),
      suggestionForRunId: options.suggestionForRunId,
    });
    if (options.snapshot) await store.snapshot(run.id, config);
    await store.setStatus(run.id, status);
    return run;
  };
  cleanups.push(async () => { coordinator.close(); await knowledge.close(); await rm(temp, { recursive: true, force: true }); await rm(stateRootForVault(root), { recursive: true, force: true }); });
  return { coordinator, store, recover, emit, seed, root, notes };
}

describe("runs left unfinished by an app restart", () => {
  it("fails tasks that never reached their Agent turn and frees the library for writing", async () => {
    const f = await fixture();
    const write = await f.seed("preparing", "write");
    const read = await f.seed("preparing", "read");
    await f.coordinator.reconcile();
    expect(await f.store.get(write.id)).toMatchObject({ status: "failed", error: "应用关闭时任务尚未完成，请重新发起" });
    expect(await f.store.get(read.id)).toMatchObject({ status: "failed", error: "应用关闭时任务尚未完成，请重新发起" });
    await expect(f.coordinator.start({ mode: "write", knowledgeBaseId: "demo", prompt: "重新构建" })).resolves.toMatchObject({ mode: "write", status: "running" });
  });

  it("keeps a turn the runtime still runs attached to its run", async () => {
    const f = await fixture();
    const run = await f.seed("running", "write", { turn: true, snapshot: true });
    f.recover.mockResolvedValue({ status: "running" });
    await f.coordinator.reconcile();
    expect(await f.store.get(run.id)).toMatchObject({ status: "running" });
    await expect(f.coordinator.start({ mode: "write", knowledgeBaseId: "demo", prompt: "另一个写入任务" })).rejects.toMatchObject({ statusCode: 409 });
    f.emit(run, { type: "turn.completed", outcome: "completed", finalAnswer: "已写入。" });
    await vi.waitFor(async () => expect(await f.store.get(run.id)).toMatchObject({ status: "completed" }));
    await expect(f.coordinator.start({ mode: "write", knowledgeBaseId: "demo", prompt: "下一个写入任务" })).resolves.toMatchObject({ mode: "write" });
  });

  it("recovers a read-only answer finished before the restart", async () => {
    const f = await fixture();
    const run = await f.seed("running", "read", { turn: true });
    f.recover.mockResolvedValue({ status: "completed", finalAnswer: "读过了" });
    await f.coordinator.reconcile();
    expect(await f.store.get(run.id)).toMatchObject({ status: "completed", result: { finalAnswer: "读过了" } });
  });

  it("recovers a Wiki suggestion check finished before the restart onto its conversation", async () => {
    const f = await fixture();
    const chat = await f.seed("completed", "read");
    const check = await f.seed("running", "read", { turn: true, suggestionForRunId: chat.id });
    f.recover.mockResolvedValue({ status: "completed", finalAnswer: '{"suggest":true,"summary":"已确定的贵州行程","page":"旅行计划"}' });
    await f.coordinator.reconcile();
    expect(await f.store.get(check.id)).toMatchObject({ status: "completed" });
    expect(await f.store.get(chat.id)).toMatchObject({ status: "completed", wikiSuggestion: { summary: "已确定的贵州行程", page: "旅行计划" } });
  });

  it("fails a task whose turn the runtime no longer knows", async () => {
    const f = await fixture();
    const run = await f.seed("running", "write", { turn: true });
    f.recover.mockResolvedValue({ status: "missing" });
    await f.coordinator.reconcile();
    expect(await f.store.get(run.id)).toMatchObject({ status: "failed", error: "上次 Agent 回合的记录已不存在，请重新发起" });
    await expect(f.coordinator.start({ mode: "write", knowledgeBaseId: "demo", prompt: "重新构建" })).resolves.toMatchObject({ mode: "write" });
  });

  it("fails a task when recovery itself throws, and keeps the reason", async () => {
    const f = await fixture();
    const run = await f.seed("running", "write", { turn: true });
    f.recover.mockRejectedValue(new Error("codex app-server 无法启动"));
    await f.coordinator.reconcile();
    expect(await f.store.get(run.id)).toMatchObject({ status: "failed", error: "无法恢复 Agent 任务状态：codex app-server 无法启动" });
    await expect(f.coordinator.start({ mode: "write", knowledgeBaseId: "demo", prompt: "重新构建" })).resolves.toMatchObject({ mode: "write" });
  });

  it("finishes a writing task that stopped during its quality check", async () => {
    const f = await fixture();
    const run = await f.seed("validating", "write", { turn: true, snapshot: true });
    await writeFile(path.join(f.root, "demo/wiki/回信.md"), "# 新回信\n新的正文");
    f.recover.mockResolvedValue({ status: "completed", finalAnswer: "已写入。" });
    await f.coordinator.reconcile();
    const finished = await f.store.get(run.id);
    expect(finished).toMatchObject({
      status: "completed",
      result: { finalAnswer: "已写入。" },
      changes: [expect.objectContaining({ path: "demo/wiki/回信.md", kind: "modified", diff: expect.stringContaining("新的正文") })],
    });
    expect(finished?.error).toBeUndefined();
    await expect(f.coordinator.start({ mode: "write", knowledgeBaseId: "demo", prompt: "重新构建" })).resolves.toMatchObject({ mode: "write" });
  });

  it.each(["write", "auto"] as const)("fails a task in %s mode whose finishing step throws, and frees the library", async (mode) => {
    const f = await fixture();
    const run = await f.coordinator.start({ mode, knowledgeBaseId: "demo", prompt: "构建这份记录" });
    await rename(f.notes, `${f.notes}-moved`);
    f.emit(run, { type: "turn.completed", outcome: "completed", finalAnswer: "已写入。" });
    await vi.waitFor(async () => expect(await f.store.get(run.id)).toMatchObject({ status: "failed" }));
    expect((await f.store.get(run.id))?.error).toMatch(/ENOENT/);
    await rename(`${f.notes}-moved`, f.notes);
    await expect(f.coordinator.start({ mode: "write", knowledgeBaseId: "demo", prompt: "重新构建" })).resolves.toMatchObject({ mode: "write" });
  });

  it("keeps the snapshot copies and the collected changes of a writing task that has just ended", async () => {
    const f = await fixture();
    const run = await f.coordinator.start({ mode: "write", knowledgeBaseId: "demo", prompt: "构建这份记录" });
    const before = path.join(stateRootForVault(f.root), "runs", run.id, "before");
    expect(existsSync(path.join(before, "demo/wiki/回信.md"))).toBe(true);
    await writeFile(path.join(f.root, "demo/wiki/回信.md"), "# 新回信\n新的正文");
    f.emit(run, { type: "turn.completed", outcome: "completed", finalAnswer: "已写入。" });
    await vi.waitFor(async () => expect(await f.store.get(run.id)).toMatchObject({ status: "completed" }));
    expect(existsSync(before)).toBe(true);
    expect(await f.store.get(run.id)).toMatchObject({ changes: [expect.objectContaining({ path: "demo/wiki/回信.md", kind: "modified", diff: expect.stringContaining("新的正文") })] });
  });

  it("keeps the ten newest snapshot copies of ended runs, drops the older ones and never touches a running turn", async () => {
    const f = await fixture();
    const runs = path.join(stateRootForVault(f.root), "runs");
    const ended: string[] = [];
    for (let index = 0; index <= SNAPSHOT_RETENTION; index += 1) {
      const run = await f.seed("completed", "write", { snapshot: true });
      await f.store.update(run.id, { createdAt: new Date(Date.UTC(2026, 0, index + 1)).toISOString() });
      ended.push(run.id);
    }
    const running = await f.seed("running", "write", { turn: true, snapshot: true });
    await f.store.update(running.id, { createdAt: "2020-01-01T00:00:00.000Z" });
    f.recover.mockResolvedValue({ status: "running" });
    await f.coordinator.reconcile();
    expect(await Promise.all(ended.map((id) => f.store.hasSnapshotCopies(id)))).toEqual([false, ...Array<boolean>(SNAPSHOT_RETENTION).fill(true)]);
    expect(existsSync(path.join(runs, ended[0]!, "run.json"))).toBe(true);
    expect(existsSync(path.join(runs, running.id, "before", "demo/wiki/回信.md"))).toBe(true);
  });
});
