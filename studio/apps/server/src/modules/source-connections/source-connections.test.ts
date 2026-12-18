import { listSourceFolders } from "../content/source-folder-catalog.js";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import Fastify, { type FastifyBaseLogger } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WikiRun } from "@the-way-here/shared";
import { stateRootForVault } from "@the-way-here/run-manager";
import type { AgentRuntimeProvider, StartAgentExecution } from "../../runtime/agent-runtime/types.js";
import { KnowledgeRuntime } from "../../runtime/knowledge-runtime.js";
import { RunCoordinator } from "../../runtime/run-coordinator.js";
import { SourceConnections } from "../../runtime/source-connections.js";
import { PageWriter } from "../content/page-writer.js";
import { registerSourceConnectionRoutes } from "../../routes/source-connection-routes.js";
import { createPiTools } from "../../runtime/agent-runtime/pi/pi-tools.js";
import type { StartRunInput } from "../../services/run-request.js";
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of cleanup.splice(0)) await close(); });
async function fixture(externalContent = false) {
  const temp = await realpath(await mkdtemp(path.join(os.tmpdir(), "twh-linked-")));
  const root = path.join(temp, "workspace");
  const original = path.join(temp, "notes");
  const content = path.join(temp, "synced", "content");
  await mkdir(root); await mkdir(original);
  if (externalContent) await mkdir(content, { recursive: true });
  await writeFile(path.join(root, "the-way-here.config.yaml"), `version: 3\n${externalContent ? `storage:\n  contentRoot: ${JSON.stringify(content)}\n` : ""}defaultKnowledgeBase: one\nknowledgeBases:\n  one:\n    paths: {wiki: app/one/wiki, sources: app/one/sources}\n  two:\n    paths: {wiki: app/two/wiki, sources: app/two/sources}\n`);
  const knowledge = await KnowledgeRuntime.create(root, "one");
  const runMap = new Map<string, WikiRun>();
  const runs = { get: vi.fn(async (id: string) => runMap.get(id)), hasActiveKnowledgeBaseRun: vi.fn(async () => false), startInternal: vi.fn(async (input: StartRunInput) => { const run = { ...input, id: `run-${runMap.size}`, status: "running" } as WikiRun; runMap.set(run.id, run); return run; }) };
  const connections = new SourceConnections(knowledge, runs);
  const app = Fastify(); registerSourceConnectionRoutes(app, knowledge, connections);
  cleanup.push(async () => { await app.close(); await connections.close(); await knowledge.close(); await rm(temp, { recursive: true, force: true }); });
  return { root, original, content, knowledge, connections, runs, runMap, app, temp };
}
function agentRuns(knowledge: KnowledgeRuntime) {
  const runtime = {
    start: vi.fn(async (input: StartAgentExecution) => ({ runtimeId: "codex" as const, sessionId: input.sessionId || "session", turnId: "turn" })),
  };
  const provider = {
    subscribe: () => () => undefined,
    resolve: vi.fn(async () => ({ runtimeId: "codex", runtime, model: { id: "test-model", inputModalities: ["text"] }, effort: "high" })),
    require: vi.fn(() => runtime),
    close: vi.fn(),
  } as unknown as AgentRuntimeProvider;
  return new RunCoordinator(knowledge, provider, { error: vi.fn(), warn: vi.fn() } as unknown as FastifyBaseLogger);
}
describe("local source directories", () => {
  it("keeps reference files and connection state inside a configured content root", async () => {
    const f = await fixture(true);
    await writeFile(path.join(f.original, "日记.md"), "原话只存在于原始目录");
    const [connection] = await f.connections.connect("one", f.original, false);
    const page = f.knowledge.index.list({ sources: true })[0];
    expect(page?.externalSource?.status, "the connected record is indexed from the content root").toBe("available");
    const reference = path.join(f.content, page!.relativePath);
    expect(await readFile(reference, "utf8")).toContain("twh_external");
    const stateFile = path.join(f.content, "app/one/sources/.connections", `${connection!.id}.json`);
    expect(JSON.parse(await readFile(stateFile, "utf8")).files).toHaveLength(1);
    await rename(path.join(f.original, "日记.md"), path.join(f.original, "改名.md"));
    await f.connections.update("one", connection!.id, false);
    expect(f.knowledge.index.get(page!.id)?.externalSource?.originalPath).toBe(path.join(f.original, "改名.md"));
    expect(await readFile(reference, "utf8")).toContain("改名.md");
    await expect(readFile(path.join(f.root, page!.relativePath))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(path.join(f.root, "app/one/sources/.connections", `${connection!.id}.json`))).rejects.toMatchObject({ code: "ENOENT" });
  });
  it("reconnects a moved folder with the same logical root and rejects other-library requests", async () => {
    const f = await fixture();
    const [connection] = await f.connections.connect("one", f.original, false, false);
    await expect(f.connections.connect("one", f.original, false, true, connection!.id)).resolves.toMatchObject([{ id: connection!.id, path: f.original }]);
    const moved = `${f.original}-moved`; await rename(f.original, moved);
    const response = await f.app.inject({ method: "POST", url: `/api/source-connections/${connection!.id}/reconnect`, payload: { knowledgeBaseId: "one", path: moved } });
    expect(response.statusCode).toBe(200);
    expect((await f.connections.list("one"))[0]).toMatchObject({ id: connection!.id, path: moved, autoBuild: false, aiWritable: false });
    const rejected = await f.app.inject({ method: "POST", url: `/api/source-connections/${connection!.id}/reconnect`, payload: { knowledgeBaseId: "two", path: moved } });
    expect(rejected.statusCode).toBe(409);
  });
  it("indexes original text without copying it and makes existing read/search flows work", async () => {
    const f = await fixture();
    const words = "# 日记\n这段原话只存在于原始目录。今天在河边散步。";
    await writeFile(path.join(f.original, "日记.md"), words);
    const [connection] = await f.connections.connect("one", f.original, false);
    expect(connection?.fileCount).toBe(1);
    const page = f.knowledge.index.list({ sources: true })[0]!;
    expect(f.knowledge.index.get(page.id)?.markdown).toBe(words);
    expect(f.knowledge.index.search("河边")[0]?.id).toBe(page.id);
    const reference = await readFile(path.join(f.root, page.relativePath), "utf8");
    expect(reference).not.toContain("今天在河边散步");
    expect(reference).toContain("twh_external");
    const writer = new PageWriter(f.knowledge);
    await writer.save(page.id, "原地修改后的正文", page.modifiedAt);
    expect(await readFile(path.join(f.original, "日记.md"), "utf8")).toBe("原地修改后的正文");
    await expect(writer.deleteSourceFolder("外部来源")).rejects.toThrow("文件夹");
    const tools = createPiTools({ cwd: f.root, config: f.knowledge.index.config, mode: "write" });
    const result = await tools.find((tool) => tool.name === "read_file")!.execute("test", { path: page.relativePath });
    expect(JSON.stringify(result)).toContain("原地修改后的正文");
    await expect(tools.find((tool) => tool.name === "write_file")!.execute("test", { path: page.relativePath, content: "修改引用" })).rejects.toThrow("允许目录");
  });
  it("edits authorized originals with AI and creates real nested folders without copying text", async () => {
    const f = await fixture();
    await writeFile(path.join(f.original, "日记.md"), "原文");
    const [connection] = await f.connections.connect("one", f.original, false, true);
    const writer = new PageWriter(f.knowledge);
    const folder = `外部来源/${connection!.id}/2026`;
    await writer.createSourceFolder(folder);
    await writer.createSourceFolder(`${folder}/十月`);
    expect((await listSourceFolders(f.knowledge)).some(item => item.path === `${folder}/十月`)).toBe(true);
    const created = await writer.createSource("新日记", `${folder}/十月`, "新正文");
    expect(created?.externalSource?.originalPath).toBe(path.join(f.original, "2026/十月/新日记.md"));
    const renamed = await writer.rename(created!.id, "新的名字", created!.modifiedAt);
    expect(renamed.externalSource?.originalPath).toContain("新的名字.md");
    const tools = createPiTools({ cwd: f.root, config: f.knowledge.index.config, mode: "write" });
    const result = await tools.find(tool => tool.name === "read_file")!.execute("read", { path: renamed.relativePath });
    const data = JSON.parse((result.content[0] as { text: string }).text);
    await tools.find(tool => tool.name === "write_file")!.execute("write", { path: renamed.relativePath, content: "AI 修改", expectedSha256: data.sha256 });
    expect(await readFile(renamed.externalSource!.originalPath, "utf8")).toBe("AI 修改");
    await expect(writer.save(renamed.id, "过期修改", renamed.modifiedAt)).rejects.toMatchObject({ statusCode: 409 });
    await f.connections.rescan("one");
    await writer.deleteSource(renamed.id);
    await expect(readFile(renamed.externalSource!.originalPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await writer.deleteSourceFolder(folder);
  });
  it("keeps reference identity across rename and leaves a tombstone after deletion", async () => {
    const f = await fixture(); await writeFile(path.join(f.original, "a.txt"), "记录原文");
    const [connection] = await f.connections.connect("one", f.original, false);
    const page = f.knowledge.index.list()[0]!;
    await rename(path.join(f.original, "a.txt"), path.join(f.original, "b.txt"));
    await f.connections.update("one", connection!.id, false);
    expect(f.knowledge.index.list()[0]?.id).toBe(page.id);
    expect(f.knowledge.index.get(page.id)?.externalSource?.originalPath).toContain("b.txt");
    await rm(path.join(f.original, "b.txt"));
    await f.connections.update("one", connection!.id, false);
    expect(f.knowledge.index.get(page.id)?.externalSource?.status).toBe("unavailable");
    expect(f.knowledge.index.get(page.id)?.markdown).not.toContain("记录原文");
    expect((await f.connections.list("one"))[0]?.pendingCount).toBe(1);
  });
  it("keeps renamed originals distinct when their previous filename is reused", async () => {
    const f = await fixture(); await writeFile(path.join(f.original, "a.md"), "第一份记录");
    const [connection] = await f.connections.connect("one", f.original, false, true);
    const first = f.knowledge.index.list()[0]!;
    const writer = new PageWriter(f.knowledge);
    await writer.rename(first.id, "b");
    const second = await writer.createSource("a", `外部来源/${connection!.id}`, "新的第二份记录");
    expect(second?.id).not.toBe(first.id);
    expect(f.knowledge.index.get(first.id)?.markdown).toBe("第一份记录");
    expect(second?.markdown).toBe("新的第二份记录");
  });
  it("watches modifications and additions, and preserves them across restart", async () => {
    const f = await fixture(); await writeFile(path.join(f.original, "a.md"), "旧内容");
    await f.connections.connect("one", f.original, false);
    await new Promise((resolve) => setTimeout(resolve, 150));
    await writeFile(path.join(f.original, "a.md"), "外部编辑器写入的新内容");
    await writeFile(path.join(f.original, "b.md"), "新增记录");
    await vi.waitFor(() => expect(f.knowledge.index.search("外部编辑器")).toHaveLength(1), { timeout: 6000 });
    expect(f.knowledge.index.list()).toHaveLength(2);
    const second = await KnowledgeRuntime.create(f.root, "one");
    expect(second.index.search("外部编辑器")).toHaveLength(1);
    await second.close();
  });
  it("rejects workspace overlap and symlink escapes, and disconnect never deletes originals", async () => {
    const f = await fixture();
    await expect(f.connections.connect("one", f.root, false)).rejects.toThrow("工作区外");
    await writeFile(path.join(f.temp, "private.md"), "不可读取的文件");
    await symlink(path.join(f.temp, "private.md"), path.join(f.original, "escape.md"));
    await writeFile(path.join(f.original, "a.md"), "真实原文");
    const [connection] = await f.connections.connect("one", f.original, false);
    expect(f.knowledge.index.list()).toHaveLength(1);
    const page = f.knowledge.index.list()[0]!;
    await rm(path.join(f.original, "a.md"));
    await symlink(path.join(f.temp, "private.md"), path.join(f.original, "a.md"));
    await f.knowledge.index.rebuild();
    expect(f.knowledge.index.get(page.id)?.markdown).not.toContain("不可读取的文件");
    await f.connections.disconnect("one", connection!.id);
    expect(await readFile(path.join(f.temp, "private.md"), "utf8")).toBe("不可读取的文件");
    expect(f.knowledge.index.get(page.id)?.externalSource?.status).toBe("unavailable");
  });
  it("binds background builds to the original library and retains changes made during a run", async () => {
    const f = await fixture(); await writeFile(path.join(f.original, "a.md"), "第一版");
    const [connection] = await f.connections.connect("one", f.original, false);
    await f.knowledge.activate("two");
    await f.connections.sync("one", connection!.id);
    expect(f.runs.startInternal.mock.calls[0]?.[0].knowledgeBaseId).toBe("one");
    await writeFile(path.join(f.original, "a.md"), "第二版");
    await f.connections.update("one", connection!.id, false);
    const firstRun = [...f.runMap.values()][0]!; firstRun.status = "completed";
    await f.connections.sync("one", connection!.id);
    expect(f.runs.startInternal).toHaveBeenCalledTimes(2);
    expect(f.knowledge.index.config.knowledgeBaseId).toBe("two");
    expect(f.knowledge.index.list()).toHaveLength(0);
  });
  it("starts a bound build for a library that is not the active one", async () => {
    const f = await fixture(); await writeFile(path.join(f.original, "a.md"), "非活动库的原文");
    const coordinator = agentRuns(f.knowledge);
    const connections = new SourceConnections(f.knowledge, coordinator);
    try {
      await f.knowledge.activate("two");
      const [connection] = await connections.connect("one", f.original, true);
      await connections.sync("one", connection!.id);
      expect(await coordinator.list("one")).toMatchObject([{ knowledgeBaseId: "one", mode: "write", status: "running" }]);
      expect((await connections.list("one"))[0]).toMatchObject({ autoBuild: true, runId: expect.any(String) });
      expect((await connections.list("one"))[0]?.error).toBeUndefined();
      expect(f.knowledge.index.config.knowledgeBaseId).toBe("two");
      await expect(coordinator.start({ mode: "read", knowledgeBaseId: "one", prompt: "浏览器旧标签页的请求" })).rejects.toMatchObject({ statusCode: 409 });
    } finally { await connections.close(); coordinator.close(); await rm(stateRootForVault(f.root), { recursive: true, force: true }); }
  });
  it("reports unavailable AI and offline directories without losing pending references", async () => {
    const f = await fixture(); await writeFile(path.join(f.original, "a.md"), "原话");
    const [connection] = await f.connections.connect("one", f.original, false);
    f.runs.startInternal.mockRejectedValueOnce(new Error("没有可用的 AI"));
    await f.connections.sync("one", connection!.id);
    expect((await f.connections.list("one"))[0]?.error).toContain("没有可用");
    await rename(f.original, `${f.original}-offline`);
    await f.connections.sync("one", connection!.id);
    expect((await f.connections.list("one"))[0]?.error).toContain("无法同步");
    expect((await f.connections.list("one"))[0]?.pendingCount).toBe(1);
  });
  it("resolves source and Wiki links in both directions, preserving inbound links after a source rename", async () => {
    const f = await fixture();
    await writeFile(path.join(f.original, "A.md"), "# A\n[[./B|另一篇]]");
    await writeFile(path.join(f.original, "B.md"), "# B\n[[wiki/理解#依据|回到理解]]");
    const [connection] = await f.connections.connect("one", f.original, false);
    const a = f.knowledge.index.list().find((page) => page.title === "A")!;
    const b = f.knowledge.index.list().find((page) => page.title === "B")!;
    const wiki = path.join(f.root, "app/one/wiki");
    await mkdir(wiki, { recursive: true });
    await writeFile(path.join(wiki, "理解.md"), `# 理解\n[[${a.id}|来源A]]\n[[${b.relativePath}|来源B]]\n[[./另一页]]`);
    await writeFile(path.join(wiki, "另一页.md"), "# 另一页\n[[./理解]]");
    await f.knowledge.index.rebuild();
    expect(f.knowledge.index.get(a.id)?.outgoingLinks[0]?.resolvedId).toBe(b.id);
    expect(f.knowledge.index.get(a.id)?.renderedMarkdown).toContain(`/page/${b.id.split("/").map(encodeURIComponent).join("/")}`);
    expect(f.knowledge.index.get(b.id)?.incomingLinks.map((page) => page.id)).toContain(a.id);
    expect(f.knowledge.index.get(b.id)?.outgoingLinks[0]?.resolvedId).toBe("wiki/理解");
    expect(f.knowledge.index.get(b.id)?.renderedMarkdown).toContain(`#${encodeURIComponent("依据")}`);
    expect(f.knowledge.index.get("wiki/理解")?.incomingLinks.map((page) => page.id)).toContain(b.id);
    expect(f.knowledge.index.get("wiki/理解")?.outgoingLinks.map((link) => link.resolvedId)).toEqual([a.id, b.id, "wiki/另一页"]);
    await rename(path.join(f.original, "B.md"), path.join(f.original, "C.md"));
    await f.connections.update("one", connection!.id, false);
    expect(f.knowledge.index.get("wiki/理解")?.outgoingLinks[1]?.resolvedId).toBe(b.id);
    expect(f.knowledge.index.get(b.id)?.title).toBe("C");
    expect(f.knowledge.index.get(b.id)?.incomingLinks.map((page) => page.id)).toContain("wiki/理解");
  });
  it("automatically schedules a bound build and clears only a successfully built version", async () => {
    const f = await fixture();
    await f.connections.start();
    await writeFile(path.join(f.original, "a.md"), "自动同步的原文");
    await f.connections.connect("one", f.original, true);
    await vi.waitFor(() => expect(f.runs.startInternal).toHaveBeenCalledTimes(1), { timeout: 7000 });
    expect(f.runs.startInternal.mock.calls[0]?.[0].knowledgeBaseId).toBe("one");
    [...f.runMap.values()][0]!.status = "completed";
    await vi.waitFor(async () => expect((await f.connections.list("one"))[0]?.pendingCount).toBe(0), { timeout: 7000 });
  }, 16000);
  it("rejects a stale library request before creating a directory connection", async () => {
    const f = await fixture();
    const response = await f.app.inject({ method: "POST", url: "/api/source-connections", payload: { knowledgeBaseId: "two", path: f.original, autoBuild: false } });
    expect(response.statusCode).toBe(409);
    expect(await f.connections.list("one")).toHaveLength(0);
  });
});

it("moves a captured diary into a connected directory with tracking and resolved backlinks intact", async () => {
  const f = await fixture();
  const [connection] = await f.connections.connect("one", f.original, false);
  const { ImportStore } = await import("../imports/import-store.js");
  const imports = new ImportStore(f.knowledge);
  const writer = new PageWriter(f.knowledge, (before, after) => imports.renameSource(before, after));
  const page = (await writer.createSource("今天", "随手记", "# 今天\n\n匿名生活记录。"))!;
  const batch = await imports.trackCreatedSource(page);
  const wikiFile = path.join(f.root, "app/one/wiki/关联.md");
  await mkdir(path.dirname(wikiFile), { recursive: true });
  await writeFile(wikiFile, `# 关联\n\n[[${page.id}|今天原话]]\n[[${page.id}#今天|当天章节]]\n`);
  await f.knowledge.index.rebuild();
  const moved = await writer.move({ pageId: page.id, folder: `外部来源/${connection!.id}`, expectedModifiedAt: page.modifiedAt });
  expect(moved.externalSource?.originalPath).toBe(path.join(f.original, "今天.md"));
  expect(await readFile(path.join(f.original, "今天.md"), "utf8")).toBe("# 今天\n\n匿名生活记录。");
  await expect(readFile(path.join(f.root, page.relativePath))).rejects.toMatchObject({ code: "ENOENT" });
  expect((await imports.list()).find(item => item.id === batch.id)?.files[0]?.storedPath).toBe(moved.relativePath);
  expect(await readFile(wikiFile, "utf8")).toContain(`[[${moved.id}|今天原话]]`);
  expect(await readFile(wikiFile, "utf8")).toContain(`[[${moved.id}#今天|当天章节]]`);
  expect(f.knowledge.index.get(moved.id)?.incomingLinks.some(item => item.title === "关联")).toBe(true);
  const restored = await writer.move({ pageId: moved.id, folder: "随手记", expectedModifiedAt: moved.modifiedAt });
  expect(restored.relativePath).toBe(page.relativePath);
  expect((await imports.list()).find(item => item.id === batch.id)?.files[0]?.storedPath).toBe(page.relativePath);
  await expect(readFile(path.join(f.original, "今天.md"))).rejects.toMatchObject({ code: "ENOENT" });
});

it("moves between internal and connected folders without overwriting or following symlinks", async () => {
  const f = await fixture();
  const [connection] = await f.connections.connect("one", f.original, false);
  const writer = new PageWriter(f.knowledge);
  const page = (await writer.createSource("今天", "随手记", "不能丢的正文"))!;
  await writeFile(path.join(f.original, "今天.md"), "已有文件");
  const input = { pageId: page.id, folder: `外部来源/${connection!.id}`, expectedModifiedAt: page.modifiedAt };
  await expect(writer.move(input)).rejects.toMatchObject({ statusCode: 409 });
  expect(await readFile(path.join(f.original, "今天.md"), "utf8")).toBe("已有文件");
  await expect(writer.move({ ...input, expectedModifiedAt: "old" })).rejects.toMatchObject({ statusCode: 409 });
  await expect(writer.move({ ...input, folder: "../escape" })).rejects.toBeInstanceOf(Error);
  await symlink(f.original, path.join(f.root, "app/one/sources/捷径"));
  await expect(writer.move({ ...input, folder: "捷径" })).rejects.toMatchObject({ statusCode: 403 });
  await mkdir(path.join(f.root, "app/one/sources/日记"));
  const moved = await writer.move({ ...input, folder: "日记" });
  expect(moved.relativePath).toBe("app/one/sources/日记/今天.md");
  const back = await writer.move({ pageId: moved.id, folder: "随手记", expectedModifiedAt: moved.modifiedAt });
  expect(back.relativePath).toBe(page.relativePath);
});

it("rolls back a move when import bookkeeping fails", async () => {
  const f = await fixture();
  const writer = new PageWriter(f.knowledge);
  const page = (await writer.createSource("今天", "随手记", "原正文"))!;
  await mkdir(path.join(f.root, "app/one/sources/日记"));
  const broken = new PageWriter(f.knowledge, async () => { throw new Error("tracking unavailable"); });
  await expect(broken.move({ pageId: page.id, folder: "日记", expectedModifiedAt: page.modifiedAt })).rejects.toThrow("tracking unavailable");
  expect(await readFile(path.join(f.root, page.relativePath), "utf8")).toBe("原正文");
  await expect(readFile(path.join(f.root, "app/one/sources/日记/今天.md"))).rejects.toMatchObject({ code: "ENOENT" });
});


it("rejects a move requested for a different library before touching files", async () => {
  const f = await fixture();
  const { registerContentRoutes } = await import("../../routes/content-routes.js");
  registerContentRoutes(f.app, f.knowledge, { runtimeCatalog: async () => [], agentAvailable: async () => false, hasActiveKnowledgeBaseRun: async () => false });
  const page = (await new PageWriter(f.knowledge).createSource("今天", "随手记", "保留原文"))!;
  const result = await f.app.inject({ method: "POST", url: "/api/sources/move", payload: { knowledgeBaseId: "two", pageId: page.id, folder: "日记", expectedModifiedAt: page.modifiedAt } });
  expect(result.statusCode).toBe(409);
  expect(await readFile(path.join(f.root, page.relativePath), "utf8")).toBe("保留原文");
});
