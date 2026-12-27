import { existsSync } from "node:fs";
import { appendFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RunSnapshots } from "./snapshots";
import { RunStore, SNAPSHOT_RETENTION } from "./index";
import type { VaultConfig } from "@the-way-here/shared";

const temporaryRoots: string[] = [];
const config = (knowledgeBaseId: string): VaultConfig => ({
  version: 3,
  name: knowledgeBaseId,
  knowledgeBaseId,
  knowledgeBases: [{ id: knowledgeBaseId, name: knowledgeBaseId }],
  adapter: "personal-growth",
  paths: { wiki: `vault/${knowledgeBaseId}/wiki`, sources: `vault/${knowledgeBaseId}/sources`, skills: "knowledge-engine/skills", tools: "knowledge-engine/tools", agentInstructions: "AGENTS.md" },
  views: {},
  agents: { defaultRuntime: "auto", runtimes: { codex: { enabled: true, command: "codex", transport: "stdio" }, pi: { enabled: true, providers: [] } } },
  validation: { commands: [] },
});

async function storeFixture(): Promise<{ store: RunStore; stateRoot: string }> {
  const root = await mkdtemp(path.join(os.tmpdir(), "the-way-here-run-store-"));
  temporaryRoots.push(root);
  return { store: new RunStore(path.join(root, "workspace"), path.join(root, "state")), stateRoot: path.join(root, "state") };
}

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("RunStore", () => {
  it("does not attribute background source reference changes to an Agent run", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "twh-reference-diff-"));
    temporaryRoots.push(root);
    const bound = config("demo");
    const reference = path.join(root, bound.paths.sources, "外部来源", "connection", "note.source.md");
    const wiki = path.join(root, bound.paths.wiki, "理解.md");
    await mkdir(path.dirname(reference), { recursive: true });
    await mkdir(path.dirname(wiki), { recursive: true });
    await writeFile(reference, "来源版本一"); await writeFile(wiki, "理解一");
    const snapshots = new RunSnapshots(root);
    const snapshot = path.join(root, "snapshot");
    await snapshots.snapshot(snapshot, bound);
    await writeFile(reference, "后台同步来源版本二"); await writeFile(wiki, "理解二");
    expect(await snapshots.collectChanges(snapshot, bound)).toMatchObject([{ path: `${bound.paths.wiki}/理解.md`, kind: "modified" }]);
    expect(await readFile(path.join(snapshot, "manifest.json"), "utf8")).not.toContain("note.source.md");
  });
  it("includes authorized local Markdown changes in the bound run snapshot", async () => {
    const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "twh-local-diff-")));
    temporaryRoots.push(root);
    const workspace = path.join(root, "workspace");
    const original = path.join(root, "notes");
    await mkdir(workspace); await mkdir(original);
    const file = path.join(original, "日记.md");
    await writeFile(file, "原文");
    const bound = config("demo");
    bound.sourceConnections = [{ id: "notes", name: "日记", path: original, autoBuild: false, aiWritable: true }];
    const snapshots = new RunSnapshots(workspace);
    const snapshot = path.join(root, "snapshot");
    await snapshots.snapshot(snapshot, bound);
    await writeFile(file, "修改后的原文");
    const changes = await snapshots.collectChanges(snapshot, bound);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ path: file, kind: "modified" });
    expect(changes[0]?.diff).toContain("+修改后的原文");
    expect(await readFile(path.join(snapshot, "before/@local/notes/日记.md"), "utf8")).toBe("原文");
  });
  it("serializes concurrent event writes without losing records", async () => {
    const { store } = await storeFixture();
    const run = await store.create("并发任务", "测试", "read", "personal", config("personal"));
    await Promise.all(Array.from({ length: 80 }, (_, index) => store.addEvent(run.id, { kind: "codex", message: `event-${index}` })));
    const restored = await store.get(run.id);
    expect(restored?.events).toHaveLength(80);
    expect(new Set(restored?.events.map((event) => event.message)).size).toBe(80);
  });

  it("persists a letter-version target alongside the Agent run", async () => {
    const { store } = await storeFixture();
    const outputTarget = { kind: "letter-version" as const, pageId: "wiki/12 回信/今天", lensId: "yanni", lensName: "雅尼", label: "雅尼视角回信" };
    const run = await store.create("雅尼视角重读", "重读这封信", "read", "personal", config("personal"), { outputTarget });
    await expect(store.get(run.id)).resolves.toMatchObject({ outputTarget });
  });

  it("persists the quoted block carried by an Agent conversation", async () => {
    const { store } = await storeFixture();
    const contextQuote = { kind: "line" as const, pageId: "wiki/01 主线/早年的线", crumb: "理解自己 › 早年的线", title: "早年的线", content: "【这一句判断】先把事做完。", excerpt: "先把事做完。", segments: [{ key: "take", kind: "take" as const, label: "这一句判断", text: "先把事做完。" }] };
    const run = await store.create("聊聊这一条", "为什么", "read", "personal", config("personal"), { contextPageId: contextQuote.pageId, contextQuote });

    await expect(store.get(run.id)).resolves.toMatchObject({ contextPageId: contextQuote.pageId, contextQuote });
  });

  it("persists the page bound to an Agent conversation", async () => {
    const { store } = await storeFixture();
    const run = await store.create("聊聊这份记录", "继续理解", "read", "personal", config("personal"), { contextPageId: "sources/日记/今天" });

    await expect(store.get(run.id)).resolves.toMatchObject({ contextPageId: "sources/日记/今天" });
  });

  it("deletes a completed run together with its snapshots", async () => {
    const { store, stateRoot } = await storeFixture();
    const run = await store.create("待删除对话", "测试", "read", "personal", config("personal"));
    await store.setStatus(run.id, "completed");
    await expect(store.delete(run.id)).resolves.toBe(true);
    await expect(store.get(run.id)).resolves.toBeUndefined();
    await expect(store.delete(run.id)).resolves.toBe(false);
    await expect(readFile(path.join(stateRoot, "runs", run.id, "run.json"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it.each(["completed", "failed", "interrupted"] as const)("keeps the before copies of a newly ended run once it is %s, along with the collected changes", async (status) => {
    const { store, stateRoot } = await storeFixture();
    const bound = config("demo");
    const wiki = path.join(store.vaultRoot, bound.paths.wiki, "理解.md");
    await mkdir(path.dirname(wiki), { recursive: true });
    await writeFile(wiki, "理解一");
    const run = await store.create("写入演示库", "测试", "write", "demo", bound);
    await store.snapshot(run.id, bound);
    await writeFile(wiki, "理解二");
    const before = path.join(stateRoot, "runs", run.id, "before");
    expect(existsSync(path.join(before, bound.paths.wiki, "理解.md"))).toBe(true);
    const changes = await store.collectChanges(run.id, bound);
    await store.setStatus(run.id, status);
    expect(existsSync(before)).toBe(true);
    expect(await store.get(run.id)).toMatchObject({ status, changes });
    expect(changes).toMatchObject([{ path: `${bound.paths.wiki}/理解.md`, kind: "modified", diff: expect.stringContaining("+理解二") }]);
  });

  it("keeps the before copies through every unfinished status and after an interruption", async () => {
    const { store, stateRoot } = await storeFixture();
    const bound = config("demo");
    const wiki = path.join(store.vaultRoot, bound.paths.wiki, "理解.md");
    await mkdir(path.dirname(wiki), { recursive: true });
    await writeFile(wiki, "理解一");
    const run = await store.create("进行中的写入", "测试", "write", "demo", bound);
    await store.snapshot(run.id, bound);
    const before = path.join(stateRoot, "runs", run.id, "before");
    for (const status of ["running", "waiting-approval", "validating"] as const) {
      await store.setStatus(run.id, status);
      expect(existsSync(before)).toBe(true);
    }
    await store.addEvent(run.id, { kind: "agent", message: "正在写入" });
    await store.markInterrupted(run.id, undefined, "测试中断");
    expect(existsSync(before)).toBe(true);
  });

  it("keeps only the newest snapshot copies of each library and never touches an unfinished run", async () => {
    const { store } = await storeFixture();
    const bound = config("demo");
    const other = config("personal");
    for (const library of [bound, other]) {
      const wiki = path.join(store.vaultRoot, library.paths.wiki, "理解.md");
      await mkdir(path.dirname(wiki), { recursive: true });
      await writeFile(wiki, "理解一");
    }
    const ended: string[] = [];
    for (let index = 0; index < SNAPSHOT_RETENTION + 2; index += 1) {
      const run = await store.create(`第 ${index + 1} 次写入`, "测试", "write", "demo", bound);
      await store.snapshot(run.id, bound);
      await store.update(run.id, { createdAt: new Date(Date.UTC(2026, 0, index + 1)).toISOString() });
      await store.setStatus(run.id, "completed");
      ended.push(run.id);
    }
    expect(await Promise.all(ended.map((id) => store.hasSnapshotCopies(id)))).toEqual([false, false, ...Array<boolean>(SNAPSHOT_RETENTION).fill(true)]);
    const elsewhere = await store.create("另一个知识库里更早结束的写入", "测试", "write", "personal", other);
    await store.snapshot(elsewhere.id, other);
    await store.update(elsewhere.id, { createdAt: "2020-01-01T00:00:00.000Z" });
    await store.setStatus(elsewhere.id, "failed");
    expect(await store.hasSnapshotCopies(elsewhere.id)).toBe(true);
    const unfinished = await store.create("更早开始、尚未结束的写入", "测试", "write", "demo", bound);
    await store.snapshot(unfinished.id, bound);
    await store.update(unfinished.id, { createdAt: "2020-01-01T00:00:00.000Z" });
    await store.pruneSnapshots();
    expect(await store.hasSnapshotCopies(unfinished.id)).toBe(true);
  });

  it("recovers the first complete object from an older corrupted run file", async () => {
    const { store, stateRoot } = await storeFixture();
    const run = await store.create("可恢复任务", "测试", "read", "personal", config("personal"));
    const runFile = path.join(stateRoot, "runs", run.id, "run.json");
    await appendFile(runFile, '{"overlapping":"legacy temp write"}', "utf8");
    const corrupted = await readFile(runFile, "utf8");
    expect(() => JSON.parse(corrupted)).toThrow();
    expect((await store.get(run.id))?.id).toBe(run.id);
    await store.setStatus(run.id, "completed");
    expect(JSON.parse(await readFile(runFile, "utf8")).status).toBe("completed");
  });

  it("maps legacy Codex thread fields into the runtime-neutral session fields", async () => {
    const { store, stateRoot } = await storeFixture();
    const runDirectory = path.join(stateRoot, "runs", "deadbeef-1234");
    await mkdir(runDirectory, { recursive: true });
    await writeFile(path.join(runDirectory, "run.json"), JSON.stringify({
      id: "deadbeef-1234",
      knowledgeBaseId: "demo",
      configSnapshot: config("demo"),
      title: "匿名演示历史任务",
      prompt: "解释匿名演示知识",
      threadId: "thread-123",
      turnId: "turn-456",
      mode: "read",
      status: "completed",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:01.000Z",
      events: [],
      approvals: [{ requestId: 7, method: "command/approval", params: { command: "safe command" } }],
      changes: [],
    }), "utf8");
    await expect(store.get("deadbeef-1234")).resolves.toMatchObject({
      runtimeId: "codex",
      runtimeSessionId: "thread-123",
      runtimeTurnId: "turn-456",
      approvals: [{ runtimeId: "codex", operation: "command", title: "Codex 请求执行操作" }],
    });
  });

  it("serializes writes per knowledge base without blocking isolated libraries", async () => {
    const { store } = await storeFixture();
    const personal = await store.create("个人库写入", "测试", "write", "personal", config("personal"));
    const demo = await store.create("演示库写入", "测试", "write", "demo", config("demo"));
    await expect(store.create("重复个人库写入", "测试", "write", "personal", config("personal"))).rejects.toThrow("personal");
    await expect(store.create("自动识别任务", "测试", "auto", "personal", config("personal"))).rejects.toThrow("personal");
    await store.setStatus(personal.id, "completed");
    const automatic = await store.create("后续自动任务", "测试", "auto", "personal", config("personal"));
    await expect(store.create("自动任务期间写入", "测试", "write", "personal", config("personal"))).rejects.toThrow("personal");
    await expect(new RunStore(store.vaultRoot, store.stateRoot).create("重启后自动任务期间写入", "测试", "auto", "personal", config("personal"))).rejects.toThrow("personal");
    await expect(store.create("并发写入", "测试", "write", "personal", config("personal"))).rejects.toThrow("personal");

    await store.setStatus(automatic.id, "completed");
    await expect(store.create("后续个人库写入", "测试", "write", "personal", config("personal"))).resolves.toMatchObject({ knowledgeBaseId: "personal" });
    await store.setStatus(demo.id, "completed");
  });
});
