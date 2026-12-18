import { afterEach, expect, it, vi } from "vitest";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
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
afterEach(() => vi.unstubAllEnvs());

/** 装好了、能起来、但模型列表永远不回来的 Codex：连不上 OpenAI 的网络下就是这样。 */
async function slowCodex(directory: string): Promise<string> {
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

it("says whether each runtime can be used without waiting for the model lists", async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "twh-registry-")));
  let registry: AgentRuntimeRegistry | undefined;
  try {
    vi.stubEnv("TWH_CODEX_COMMAND", await slowCodex(root));
    registry = await AgentRuntimeRegistry.create(config.agents, root);
    const pending = new Promise<string>(resolve => setTimeout(() => resolve("pending"), 1000));
    expect(await Promise.race([registry.status(), pending])).not.toBe("pending");
    expect((await registry.status()).find(runtime => runtime.id === "codex")).toMatchObject({ available: true, models: [] });
    // 模型列表是另一回事：要它的调用方照旧等它。
    expect(await Promise.race([registry.catalog(), pending])).toBe("pending");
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
    expect((await registry.status()).find(runtime => runtime.id === "codex")).toMatchObject({ available: false });
    const catalog = await registry.catalog();
    // 问过之后两边是同一份，不会一处说能用、一处说不能。
    expect(await registry.status()).toEqual(catalog);
  } finally {
    registry?.close();
    await rm(root, { recursive: true, force: true });
  }
});
