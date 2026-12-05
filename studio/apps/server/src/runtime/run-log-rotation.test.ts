import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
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

async function fixture(script?: string) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "twh-log-rotation-")));
  await writeFile(path.join(root, "the-way-here.config.yaml"), "version: 3\ndefaultKnowledgeBase: demo\nknowledgeBases:\n  demo:\n    paths:\n      wiki: demo/wiki\n      sources: demo/sources\n");
  if (script) {
    await mkdir(path.join(root, "knowledge-engine/tools"), { recursive: true });
    await writeFile(path.join(root, "knowledge-engine/tools/rotate_wiki_log.py"), script);
  }
  const knowledge = await KnowledgeRuntime.create(root, "demo");
  let listener!: (event: AgentRuntimeEnvelope) => void;
  let sequence = 0;
  const runtime = {
    start: vi.fn(async (input: StartAgentExecution) => ({ runtimeId: "codex" as const, sessionId: input.sessionId || `session-${++sequence}`, turnId: `turn-${sequence}` })),
  };
  const provider = {
    subscribe: (callback: typeof listener) => { listener = callback; return () => undefined; },
    resolve: vi.fn(async () => ({ runtimeId: "codex", runtime, model: { id: "test-model", inputModalities: ["text"] }, effort: "high" })),
    require: vi.fn(() => runtime),
    close: vi.fn(),
  } as unknown as AgentRuntimeProvider;
  const coordinator = new RunCoordinator(knowledge, provider, { error: vi.fn(), warn: vi.fn() } as unknown as FastifyBaseLogger);
  const emit = (run: WikiRun, event: AgentRuntimeEvent) => listener({ ref: { runtimeId: run.runtimeId!, sessionId: run.runtimeSessionId!, turnId: run.runtimeTurnId! }, event });
  const events = async (run: WikiRun) => (await coordinator.get(run.id))?.events ?? [];
  const marker = () => readFile(path.join(root, "rotated.txt"), "utf8");
  cleanups.push(async () => { coordinator.close(); await knowledge.close(); await rm(root, { recursive: true, force: true }); await rm(stateRootForVault(root), { recursive: true, force: true }); });
  return { coordinator, emit, events, marker };
}

const ROTATED = 'import pathlib\npathlib.Path("rotated.txt").write_text("ran", encoding="utf-8")\nprint("bytes=360100 max_bytes=100000 rotated=1 archives=4 entries=164")\n';
const BROKEN = 'import sys\nprint("构建日志超过阈值，但没有可归档的条目", file=sys.stderr)\nsys.exit(2)\n';

describe("wiki log rotation after a run", () => {
  it("archives an oversized build log after a writing run even without configured validation commands", async () => {
    const { coordinator, emit, events, marker } = await fixture(ROTATED);
    const run = await coordinator.start({ mode: "write", knowledgeBaseId: "demo", prompt: "构建这份记录" });
    emit(run, { type: "turn.completed", outcome: "completed", finalAnswer: "已写入。" });
    await vi.waitFor(async () => expect((await coordinator.get(run.id))?.status).toBe("completed"));
    expect(await marker()).toBe("ran");
    expect((await events(run)).some((event) => event.kind === "validation" && event.message?.includes("rotate_wiki_log.py：bytes=360100 max_bytes=100000 rotated=1 archives=4 entries=164"))).toBe(true);
  });

  it("records a failed rotation as a diagnostic and still completes the run", async () => {
    const { coordinator, emit, events } = await fixture(BROKEN);
    const run = await coordinator.start({ mode: "write", knowledgeBaseId: "demo", prompt: "构建这份记录" });
    emit(run, { type: "turn.completed", outcome: "completed", finalAnswer: "已写入。" });
    await vi.waitFor(async () => expect((await coordinator.get(run.id))?.status).toBe("completed"));
    expect((await events(run)).some((event) => event.kind === "diagnostic" && event.message?.includes("构建日志轮换没有完成：构建日志超过阈值"))).toBe(true);
  });

  it("leaves read-only runs alone and skips a workspace that has no rotation tool", async () => {
    const withTool = await fixture(ROTATED);
    const read = await withTool.coordinator.start({ mode: "read", knowledgeBaseId: "demo", prompt: "看看最近的状态" });
    withTool.emit(read, { type: "turn.completed", outcome: "completed", finalAnswer: "最近的状态是……" });
    await vi.waitFor(async () => expect((await withTool.coordinator.get(read.id))?.status).toBe("completed"));
    await expect(withTool.marker()).rejects.toThrow();

    const withoutTool = await fixture();
    const write = await withoutTool.coordinator.start({ mode: "write", knowledgeBaseId: "demo", prompt: "构建这份记录" });
    withoutTool.emit(write, { type: "turn.completed", outcome: "completed", finalAnswer: "已写入。" });
    await vi.waitFor(async () => expect((await withoutTool.coordinator.get(write.id))?.status).toBe("completed"));
    expect((await withoutTool.events(write)).some((event) => event.message?.includes("构建日志轮换"))).toBe(false);
  });
});
