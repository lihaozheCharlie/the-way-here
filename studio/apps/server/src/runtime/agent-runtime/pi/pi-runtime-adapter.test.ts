import { afterEach, describe, expect, it } from "vitest";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { VaultConfig } from "@the-way-here/shared";
import { normalizePiEvent, piSystemPrompt } from "./pi-runtime-adapter.js";
import { createPiTools } from "./pi-tools.js";

const temporaryRoots: string[] = [];
afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

const config: VaultConfig = {
  version: 3, name: "Demo", knowledgeBaseId: "demo", knowledgeBases: [{ id: "demo", name: "Demo" }], adapter: "personal-growth",
  paths: { wiki: "demo/wiki", sources: "demo/sources", skills: "knowledge-engine/skills", tools: "knowledge-engine/tools", agentInstructions: "AGENTS.md" },
  views: {}, agents: { defaultRuntime: "auto", runtimes: { codex: { enabled: true, command: "codex", transport: "stdio" }, pi: { enabled: true, providers: [] } } },
  validation: { commands: [] },
};

function named(...names: string[]): AgentTool[] {
  return names.map(name => ({ name } as unknown as AgentTool));
}

describe("Pi system prompt", () => {
  it("does not promise a server-side check for a knowledge base that has none", () => {
    const prompt = piSystemPrompt(config, named("list_files", "search_text", "read_file", "edit_file", "append_file", "write_file"));
    expect(prompt).toContain("本轮结束后 Studio 服务端运行的检查：无（这个知识库没有配置服务端检查）");
    expect(prompt).toContain("正文由工具保护");
    expect(prompt).toContain("当前环境不提供 shell");
  });

  it("names the configured checks and the sandbox limits when the run has a shell", () => {
    const withCommands = { ...config, validation: { commands: [["python3", "knowledge-engine/tools/validate_wiki_links.py"]] } };
    const prompt = piSystemPrompt(withCommands, named("read_file", "write_file", "bash"));
    expect(prompt).toContain("python3 knowledge-engine/tools/validate_wiki_links.py。");
    expect(prompt).toContain("Skills 里要求运行的命令用 bash 运行");
    expect(prompt).toContain("没有网络");
    expect(prompt).not.toContain("不提供 shell");
  });

  it("only describes the tools a frozen-evidence run actually has", () => {
    const prompt = piSystemPrompt(config, named("read_knowledge_evidence"));
    expect(prompt).not.toContain("edit_file");
    expect(prompt).not.toContain("totalLines");
    expect(prompt).toContain("只使用当前提供的工具");
  });
});

describe("Pi tool events", () => {
  it("carries the reason a tool failed into the run detail", () => {
    const text = [{ type: "text", text: "文件已被其他操作修改，请重新读取后再写入" }];
    expect(normalizePiEvent({ type: "tool_execution_end", toolCallId: "c1", toolName: "write_file", result: { content: text }, isError: true }))
      .toEqual({ type: "tool.completed", callId: "c1", toolName: "write_file", success: false, summary: "文件已被其他操作修改，请重新读取后再写入" });
    expect(normalizePiEvent({ type: "tool_execution_end", toolCallId: "c2", toolName: "write_file", result: { content: text }, isError: false }))
      .toEqual({ type: "tool.completed", callId: "c2", toolName: "write_file", success: true });
  });

  it("offers the shell tool only where the caller allows one", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "twh-pi-prompt-"));
    temporaryRoots.push(root);
    for (const dir of [config.paths.wiki, config.paths.sources, config.paths.tools]) await mkdir(path.join(root, dir), { recursive: true });
    const names = (shell: boolean, mode: "read" | "write") => createPiTools({ cwd: root, config, mode }, shell).map(tool => tool.name);
    expect(names(true, "read")).toContain("bash");
    expect(names(true, "write")).toContain("bash");
    expect(names(false, "write")).not.toContain("bash");
    expect(piSystemPrompt(config, createPiTools({ cwd: root, config, mode: "write" }, true))).toContain("系统沙箱");
  });
});
