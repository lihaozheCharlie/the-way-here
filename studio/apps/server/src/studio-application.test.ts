import { mkdtemp, mkdir, writeFile, rm, realpath } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { expect, it, vi } from "vitest";
import { StudioApplication } from "./studio-application.js";
import { StudioServer } from "./studio-server.js";
import { stateRootForVault } from "@the-way-here/run-manager";

// 这条用例只看接口都登记上了。/api/vault 会顺带问 Codex 装没装，装了的机器上真会去问 CLI 要模型列表，
// 网慢时要几十秒；指到一个不存在的程序上，这条用例就不随机器变。
vi.stubEnv("TWH_CODEX_COMMAND", path.join(os.tmpdir(), "twh-test-without-codex"));

it.each([
  ["desktop", (vaultRoot: string) => StudioApplication.create({ vaultRoot })],
  ["web", (vaultRoot: string) => StudioServer.create({ vaultRoot, development: true })],
] as const)("registers the shared content APIs for %s without opening a port", { timeout: 20_000 }, async (_host, create) => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "twh-embedded-")));
  let runtime: StudioApplication | StudioServer | undefined;
  try {
    await mkdir(path.join(root,"sources"));await mkdir(path.join(root,"wiki"));
    await writeFile(path.join(root,"sources","anonymous.md"),"# 匿名记录\n\n虚构测试材料。");
    runtime=await create(root);
    await runtime.app.ready();
    expect(runtime.app.server.listening).toBe(false);
    expect((await runtime.app.inject('/api/search?sources=true&q='+encodeURIComponent('虚构测试'))).json()).toHaveLength(1);
    for (const url of [
      "/api/health", "/api/vault", "/api/storage/policy", "/api/pages", "/api/sources/folders",
      "/api/capture/history?knowledgeBaseId=default", "/api/build/skills", "/api/lenses",
      "/api/views/today", "/api/views/timeline", "/api/views/life-map", "/api/views/letters",
      "/api/views/relationships", "/api/views/graph", "/api/views/cards/cycles",
    ]) {
      expect((await runtime.app.inject(url)).statusCode, url).toBe(200);
    }
    expect((await runtime.app.inject('/')).statusCode).toBe(404);
    const active = (await runtime.app.inject("/api/vault")).json().knowledgeBaseId as string;
    expect((await runtime.app.inject("/api/dreams/points?knowledgeBaseId=" + encodeURIComponent(active))).json())
      .toEqual({ knowledgeBaseId: active, points: [] });
    const stale = await runtime.app.inject({ method: "POST", url: "/api/runs", headers: { "x-twh-knowledge-base": "stale-tab" }, payload: { mode: "read", prompt: "不要写入", knowledgeBaseId: active } });
    expect(stale.statusCode).toBe(409);
    const cross = await runtime.app.inject({ method: "POST", url: "/api/runs", payload: { mode: "read", prompt: "不要写入", knowledgeBaseId: "other-library" } });
    expect(cross.statusCode).toBe(409);
    const injected = await runtime.app.inject({ method: "POST", url: "/api/runs", payload: { mode: "read", prompt: "不要写入", knowledgeBaseId: "other-library", internal: true, suggestionForRunId: "run-1", conversationBuildRunIds: [] } });
    expect(injected.statusCode).toBe(409);
    expect((await runtime.app.inject({ method: "GET", url: "/api/runs", headers: { "x-twh-knowledge-base": "stale-tab" } })).statusCode).toBe(200);
    expect(runtime.app.server.listening).toBe(false);
  } finally {await runtime?.close();await rm(root,{recursive:true,force:true});await rm(stateRootForVault(root),{recursive:true,force:true});}
});
