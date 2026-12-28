import { mkdtemp, mkdir, writeFile, rm, realpath } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { expect, it, vi } from "vitest";
import { StudioApplication } from "./studio-application.js";
import { StudioServer } from "./studio-server.js";
import { stateRootForVault } from "@the-way-here/run-manager";

const withoutCodex = path.join(os.tmpdir(), "twh-test-without-codex");
// 这条用例只看接口都登记上了，不随这台机器装没装 Codex、网快不快而变：指到一个不存在的程序上。
vi.stubEnv("TWH_CODEX_COMMAND", withoutCodex);

/** 一个装好了、能起来、但模型列表永远不回来的 Codex。连不上 OpenAI 的网络下就是这样：列表要等它那边超时。 */
async function writeSlowCodex(directory: string): Promise<string> {
  const file = path.join(directory, "codex");
  await writeFile(file, `#!/usr/bin/env node
if (process.argv[2] === "--version") { console.log("codex-cli 0.0.0-test"); process.exit(0); }
else if (process.argv[2] === "app-server") {
  let buffer = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", chunk => {
    buffer += chunk;
    for (let at = buffer.indexOf("\\n"); at >= 0; at = buffer.indexOf("\\n")) {
      const line = buffer.slice(0, at); buffer = buffer.slice(at + 1);
      if (!line.trim()) continue;
      const message = JSON.parse(line);
      if (message.method === "initialize") process.stdout.write(JSON.stringify({ id: message.id, result: { userAgent: "test" } }) + "\\n");
    }
  });
} else process.exit(1);
`, { mode: 0o755 });
  return file;
}

it("opens the library without waiting for a Codex model list that never arrives", { timeout: 15_000 }, async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "twh-slow-codex-")));
  const tools = await mkdtemp(path.join(os.tmpdir(), "twh-slow-codex-bin-"));
  let runtime: StudioApplication | undefined;
  vi.stubEnv("TWH_CODEX_COMMAND", await writeSlowCodex(tools));
  try {
    await mkdir(path.join(root, "sources")); await mkdir(path.join(root, "wiki"));
    await writeFile(path.join(root, "sources", "anonymous.md"), "# 匿名记录\n\n虚构测试材料。");
    runtime = await StudioApplication.create({ vaultRoot: root, log: false });
    let timer: NodeJS.Timeout | undefined;
    const vault = await Promise.race([
      runtime.app.inject("/api/vault").then(response => response.json()),
      new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), 3000); }),
    ]).finally(() => clearTimeout(timer));
    // 读知识库是打开应用的第一步，只该等「这个 AI 能不能用」（本机就能判断），不该等它的模型列表。
    expect(vault, "/api/vault did not answer within 3 seconds").toBeDefined();
    // 「AI 能不能用」问的是用户选中的那一种。这里什么都没选（默认停在第三方模型上，没配密钥），
    // 机器上装着 Codex 也不算能用，不然界面说能用、一发就报错。
    expect(vault!.agentAvailable).toBe(false);
    // 运行方式的目录也一样：打开应用时对话面板和首次引导都要它，里面对不上模型的那个运行方式先给空列表。
    const within = <T,>(work: Promise<T>) => {
      let timer: NodeJS.Timeout | undefined;
      return Promise.race([work, new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), 3000); })]).finally(() => clearTimeout(timer));
    };
    const catalog = await within(runtime.app.inject("/api/agent-runtimes").then(response => response.json()));
    expect(catalog, "/api/agent-runtimes did not answer within 3 seconds").toBeDefined();
    expect(catalog!.find((runtime: { id: string }) => runtime.id === "codex")).toMatchObject({ available: true, models: [] });
    // 明确要 Codex 的模型时才等它。
    expect(await within(runtime.app.inject("/api/agent-runtimes?models=codex"))).toBeUndefined();
    const rejected = await runtime.app.inject("/api/agent-runtimes?models=unknown");
    expect(rejected.statusCode).toBe(400);
    expect(rejected.json()).toEqual({ error: expect.any(String) });
    // 选了 Codex 才算能用：只查命令在不在，不用等它的模型列表。
    const settings = (await runtime.app.inject("/api/agent-settings")).json();
    const chosen = await runtime.app.inject({ method: "PUT", url: "/api/agent-settings", payload: { ...settings, runtimeId: "codex", codex: { model: "gpt-test", effort: "high" } } });
    expect(chosen.statusCode).toBe(200);
    expect((await within(runtime.app.inject("/api/vault").then(response => response.json())))!.agentAvailable).toBe(true);
  } finally {
    vi.stubEnv("TWH_CODEX_COMMAND", withoutCodex);
    await runtime?.close();
    await rm(root, { recursive: true, force: true }); await rm(tools, { recursive: true, force: true });
    await rm(stateRootForVault(root), { recursive: true, force: true });
  }
});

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
      "/api/views/today", "/api/views/timeline", "/api/views/life-map", "/api/views/overview", "/api/views/letters",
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
