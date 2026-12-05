import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { FastifyBaseLogger } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentRuntimeEvent, WikiRun } from "@the-way-here/shared";
import { stateRootForVault } from "@the-way-here/run-manager";
import type { AgentRuntimeEnvelope, AgentRuntimeProvider, StartAgentExecution } from "./agent-runtime/types.js";
import { KnowledgeRuntime } from "./knowledge-runtime.js";
import { RunCoordinator } from "./run-coordinator.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

async function fixture() {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "twh-run-tool-failure-")));
  await writeFile(path.join(root, "the-way-here.config.yaml"), "version: 3\ndefaultKnowledgeBase: demo\nknowledgeBases:\n  demo:\n    paths:\n      wiki: demo/wiki\n      sources: demo/sources\n");
  const knowledge = await KnowledgeRuntime.create(root, "demo");
  let listener!: (event: AgentRuntimeEnvelope) => void;
  const runtime = {
    start: vi.fn(async (input: StartAgentExecution) => ({ runtimeId: "codex" as const, sessionId: input.sessionId || "session", turnId: "turn" })),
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
  return { coordinator, emit };
}

describe("run detail for tool calls", () => {
  it("shows why a tool failed and stays quiet when it worked", async () => {
    const { coordinator, emit } = await fixture();
    const run = await coordinator.start({ mode: "write", knowledgeBaseId: "demo", prompt: "构建这份记录" });
    emit(run, { type: "tool.completed", callId: "ok", toolName: "read_file", success: true });
    emit(run, { type: "tool.completed", callId: "stale", toolName: "write_file", success: false, summary: "文件已被其他操作修改，请重新读取后再写入" });
    emit(run, { type: "tool.completed", callId: "opaque", toolName: "edit_file", success: false });
    emit(run, { type: "turn.completed", outcome: "completed", finalAnswer: "已写入。" });
    await vi.waitFor(async () => expect((await coordinator.get(run.id))?.status).toBe("completed"));
    const messages = ((await coordinator.get(run.id))?.events ?? []).filter(event => event.kind === "tool").map(event => event.message);
    expect(messages).toEqual(["read_file已完成", "write_file失败：文件已被其他操作修改，请重新读取后再写入", "edit_file失败"]);
  });
});
