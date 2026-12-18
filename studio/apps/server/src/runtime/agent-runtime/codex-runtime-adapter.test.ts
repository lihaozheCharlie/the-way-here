import { afterEach, describe, expect, it, vi } from "vitest";
import { CodexAppServer } from "@the-way-here/codex-bridge";
import type { VaultConfig } from "@the-way-here/shared";
import { CodexRuntimeAdapter } from "./codex-runtime-adapter.js";
import type { StartAgentExecution } from "./types.js";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const config: VaultConfig = {
  version: 3, name: "Demo", knowledgeBaseId: "demo", knowledgeBases: [{ id: "demo", name: "Demo" }], adapter: "personal-growth",
  paths: { wiki: "demo/wiki", sources: "demo/sources", skills: "knowledge-engine/skills", tools: "knowledge-engine/tools", agentInstructions: "AGENTS.md" },
  views: {}, agents: { defaultRuntime: "auto", runtimes: { codex: { enabled: true, command: "codex", transport: "stdio" }, pi: { enabled: true, providers: [] } } },
  validation: { commands: [] },
};
afterEach(() => vi.restoreAllMocks());

describe("Codex executable diagnostics", () => {
  it("distinguishes a missing program from a permission failure", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "twh-codex-probe-"));
    try {
      const missing = await new CodexRuntimeAdapter(path.join(directory, "missing")).inspect();
      expect(missing).toMatchObject({ available: false, reason: expect.stringContaining("未找到") });
      if (process.platform !== "win32") {
        const blocked = path.join(directory, "blocked");
        await writeFile(blocked, "#!/bin/sh\nexit 0\n", { mode: 0o600 });
        const result = await new CodexRuntimeAdapter(blocked).inspect();
        expect(result).toMatchObject({ available: false, reason: expect.stringContaining("EACCES") });
      }
      expect(CodexAppServer.availability(process.execPath)).toEqual({ available: true });
      // 同样的判断不用起 app-server。
      const listModels = vi.spyOn(CodexAppServer.prototype, "listModels");
      expect(await new CodexRuntimeAdapter(path.join(directory, "missing")).probe()).toEqual({ available: false, reason: expect.stringContaining("未找到") });
      expect(await new CodexRuntimeAdapter(process.execPath).probe()).toEqual({ available: true });
      expect(listModels).not.toHaveBeenCalled();
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
  it("waits for the model list only when asked for the models", async () => {
    vi.spyOn(CodexAppServer.prototype, "listModels").mockImplementation(() => new Promise(() => {}));
    const adapter = new CodexRuntimeAdapter(process.execPath);
    expect(await adapter.probe()).toEqual({ available: true });
    const pending = new Promise<string>(resolve => setTimeout(() => resolve("pending"), 300));
    expect(await Promise.race([adapter.inspect(), pending])).toBe("pending");
  });
});

describe("Codex per-turn permissions", () => {
  it.each([
    ["auto", false, false], ["write", false, false], ["read", false, true], ["auto", true, true], ["write", true, true],
  ] as const)("uses %s mode with strictReadOnly=%s", async (mode, strictReadOnly, readOnly) => {
    const start = vi.spyOn(CodexAppServer.prototype, "startTurn").mockResolvedValue("turn-1");
    const adapter = new CodexRuntimeAdapter("unused");
    try {
      await adapter.start({ cwd: "/demo", prompt: "用户请求", model: "demo", effort: "high", config, mode, strictReadOnly, sessionId: "existing-session" });
      expect(start).toHaveBeenCalledWith("existing-session", expect.any(String), "/demo", expect.objectContaining({ readOnly }));
    } finally { adapter.close(); }
  });

  it("keeps automatic write permissions after resuming an existing session", async () => {
    const start = vi.spyOn(CodexAppServer.prototype, "startTurn").mockRejectedValueOnce(new Error("session needs resume")).mockResolvedValue("turn-2");
    const resume = vi.spyOn(CodexAppServer.prototype, "resumeThread").mockResolvedValue(undefined);
    const adapter = new CodexRuntimeAdapter("unused");
    try {
      const input: StartAgentExecution = { cwd: "/demo", prompt: "重新生成回信并保存", model: "demo", effort: "high", config, mode: "auto", sessionId: "existing-session" };
      await adapter.start(input);
      expect(resume).toHaveBeenCalledWith("existing-session", "/demo");
      expect(start).toHaveBeenCalledTimes(2);
      expect(start.mock.calls[1]![3]).toMatchObject({ readOnly: false });
    } finally { adapter.close(); }
  });

  it("adds the content-root Wiki and sources directories to a sandboxed write turn", async () => {
    const start = vi.spyOn(CodexAppServer.prototype, "startTurn").mockResolvedValue("turn-1");
    const adapter = new CodexRuntimeAdapter("unused");
    try {
      const connection = { id: "c1", name: "Notes", path: "/notes", autoBuild: false, aiWritable: true };
      const run = (config: VaultConfig) => adapter.start({ cwd: "/workspace", prompt: "更新 Wiki", model: "demo", effort: "high", config, mode: "write", sessionId: "existing-session" });
      await run({ ...config, sourceConnections: [connection], storage: { contentRoot: "/synced/library" } });
      await run({ ...config, sourceConnections: [connection] });
      await run({ ...config, storage: { contentRoot: "/synced/library" } });
      expect(start.mock.calls.map((call) => call[3])).toEqual([
        expect.objectContaining({ readOnly: false, workspaceWrite: true, writableRoots: ["/notes", "/synced/library/demo/wiki", "/synced/library/demo/sources"] }),
        expect.objectContaining({ readOnly: false, workspaceWrite: true, writableRoots: ["/notes", "/workspace/demo/wiki", "/workspace/demo/sources"] }),
        expect.objectContaining({ readOnly: false, workspaceWrite: false }),
      ]);
    } finally { adapter.close(); }
  });
});

describe("bundled standalone Node retrieval compatibility",()=>{
 it("uses bundled Node directly without the Electron run-as-node environment",async()=>{
  const before=process.env.TWH_BUNDLED_NODE;process.env.TWH_BUNDLED_NODE="/anonymous runtime/node";
  const start=vi.spyOn(CodexAppServer.prototype,"startTurn").mockResolvedValue("turn");const adapter=new CodexRuntimeAdapter("unused");
  try {await adapter.start({cwd:"/demo",prompt:"anonymous search",model:"demo",effort:"low",config,mode:"read",sessionId:"ordinary-session"});const prompt=start.mock.calls[0]![1];expect(prompt).toContain("'/anonymous runtime/node'");expect(prompt).not.toContain("ELECTRON_RUN_AS_NODE");}
  finally {adapter.close();if(before===undefined)delete process.env.TWH_BUNDLED_NODE;else process.env.TWH_BUNDLED_NODE=before;}
 });
});
