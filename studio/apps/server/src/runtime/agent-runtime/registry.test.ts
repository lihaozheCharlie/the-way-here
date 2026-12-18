import { afterEach, expect, it, vi } from "vitest";
import { chmod, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { VaultConfig } from "@the-way-here/shared";
import { AgentRuntimeRegistry } from "./registry.js";

const config: VaultConfig = {
  version: 3, name: "Demo", knowledgeBaseId: "demo", knowledgeBases: [{ id: "demo", name: "Demo" }], adapter: "personal-growth",
  paths: { wiki: "demo/wiki", sources: "demo/sources", skills: "knowledge-engine/skills", tools: "knowledge-engine/tools", agentInstructions: "AGENTS.md" },
  views: {}, agents: { defaultRuntime: "auto", runtimes: { codex: { enabled: true, command: "codex", transport: "stdio" }, pi: { enabled: true, providers: [] } } },
  validation: { commands: [] },
};
const pending = (ms = 1000) => new Promise<string>(resolve => setTimeout(() => resolve("pending"), ms));
const codexOf = (runtimes: Awaited<ReturnType<AgentRuntimeRegistry["catalog"]>>) => runtimes.find(runtime => runtime.id === "codex")!;
afterEach(() => vi.unstubAllEnvs());

/** 装好了、能起来、但模型列表永远不回来的 Codex：连不上 OpenAI 的网络下就是这样。 */
async function slowCodex(file: string): Promise<void> {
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
}

async function fixture() {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "twh-registry-")));
  vi.stubEnv("TWH_CODEX_COMMAND", path.join(root, "codex"));
  await slowCodex(path.join(root, "codex"));
  const registry = await AgentRuntimeRegistry.create(config.agents, root);
  return { registry, close: async () => { registry.close(); await rm(root, { recursive: true, force: true }); } };
}

it("lists the runtimes without waiting for any model list", async () => {
  const { registry, close } = await fixture();
  try {
    // 能不能用照给；Codex 的模型列表是另一回事，这时候还没有，就明说没有。
    expect(await Promise.race([registry.catalog(), pending()])).not.toBe("pending");
    expect(codexOf(await registry.catalog())).toMatchObject({ available: true, models: [] });
    expect(await Promise.race([registry.models("codex"), pending()])).toBe("pending");
  } finally { await close(); }
});

it("asks only the runtime a task is set to use", async () => {
  const { registry, close } = await fixture();
  try {
    // 没配第三方模型的密钥：这件事本机就知道，不用去等 Codex 的模型列表再报错。
    await expect(Promise.race([registry.resolve("pi", "global-third-party/deepseek-v4-pro", "high"), pending()])).rejects.toThrow("第三方模型当前不可用");
    // 选了 Codex 的任务才等它的列表。
    expect(await Promise.race([registry.resolve("codex", undefined, undefined), pending()])).toBe("pending");
  } finally { await close(); }
});

it("says whether Codex can be used without running it", async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "twh-registry-")));
  let registry: AgentRuntimeRegistry | undefined;
  try {
    // 一个一运行就报错的 Codex：只查命令在不在，所以算装了；真用它时才会知道它起不来。
    await writeFile(path.join(root, "broken"), "#!/bin/sh\nexit 3\n", { mode: 0o755 });
    vi.stubEnv("TWH_CODEX_COMMAND", path.join(root, "broken"));
    registry = await AgentRuntimeRegistry.create(config.agents, root);
    expect(codexOf(await registry.catalog())).toMatchObject({ available: true });
    await chmod(path.join(root, "broken"), 0o600);
    expect(codexOf(await registry.catalog(true))).toMatchObject({ available: false, reason: expect.stringContaining("EACCES") });
    vi.stubEnv("TWH_CODEX_COMMAND", path.join(root, "missing"));
    const bare = await AgentRuntimeRegistry.create(config.agents, root);
    try { expect(codexOf(await bare.catalog())).toMatchObject({ available: false, reason: expect.stringContaining("未找到") }); } finally { bare.close(); }
  } finally {
    registry?.close();
    await rm(root, { recursive: true, force: true });
  }
});

it("agrees with the model list once a runtime has answered", async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "twh-registry-")));
  let registry: AgentRuntimeRegistry | undefined;
  try {
    vi.stubEnv("TWH_CODEX_COMMAND", path.join(root, "missing"));
    registry = await AgentRuntimeRegistry.create(config.agents, root);
    expect(codexOf(await registry.catalog())).toMatchObject({ available: false });
    const answered = await registry.models("codex");
    // 问过之后目录里是同一份，不会一处说能用、一处说不能。
    expect(codexOf(await registry.catalog())).toEqual(answered);
  } finally {
    registry?.close();
    await rm(root, { recursive: true, force: true });
  }
});
