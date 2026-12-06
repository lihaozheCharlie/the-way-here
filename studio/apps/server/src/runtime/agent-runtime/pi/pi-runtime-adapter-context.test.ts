import { describe, expect, it } from "vitest";
import { createAssistantMessageEventStream, type Api, type AssistantMessage, type Context, type JsonObject, type Model, type Usage } from "@earendil-works/pi-ai";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AgentRuntimeEvent, VaultConfig } from "@the-way-here/shared";
import type { StartAgentExecution } from "../types.js";
import { conversationMessages, PiRuntimeAdapter } from "./pi-runtime-adapter.js";
import { PiSessionRepository } from "./pi-session-repository.js";

const config: VaultConfig = {
  version: 3, name: "Demo", knowledgeBaseId: "demo", knowledgeBases: [{ id: "demo", name: "Demo" }], adapter: "personal-growth",
  paths: { wiki: "demo/wiki", sources: "demo/sources", skills: "knowledge-engine/skills", tools: "knowledge-engine/tools", agentInstructions: "AGENTS.md" },
  views: {}, agents: { defaultRuntime: "pi", runtimes: { codex: { enabled: true, command: "codex", transport: "stdio" }, pi: { enabled: true, providers: [] } } },
  validation: { commands: [] },
};
// Window 100_000 with 20_000 output: 80_000 usable, so results are dropped from 56_000, a summary is written from 64_000, the turn wraps up from 68_000.
const provider = {
  id: "global-third-party", name: "Tiny", protocol: "openai-completions" as const, baseUrl: "http://127.0.0.1:9/v4", apiKey: "test-key",
  models: [{ id: "tiny", displayName: "Tiny", reasoning: false, contextWindow: 100_000, maxOutputTokens: 20_000, inputModalities: ["text" as const], supportedReasoningEfforts: ["off" as const], defaultReasoningEffort: "off" as const }],
};

type Script = (messages: AgentMessage[]) => AssistantMessage;
const usage = (tokens: number, input = tokens): Usage => ({ input, output: tokens - input, cacheRead: 0, cacheWrite: 0, totalTokens: tokens, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } });
const say = (text: string) => ({ type: "text" as const, text });
const call = (id: string, name: string, args: Record<string, unknown> = {}) => ({ type: "toolCall" as const, id, name, arguments: args as JsonObject });
const read = (id: string) => call(id, "read_file", { path: "demo/wiki/a.md" });
function reply(content: AssistantMessage["content"], tokens: number, stopReason: AssistantMessage["stopReason"] = "stop", errorMessage?: string, input = tokens): AssistantMessage {
  return { role: "assistant", api: "openai-completions", provider: provider.id, model: "tiny", content, stopReason, errorMessage, timestamp: Date.now(), usage: usage(tokens, input) };
}
const refused = (): AssistantMessage => reply([say("")], 1, "error", '{"code":"1261","message":"Prompt too long"}');
const summary = (): AssistantMessage => reply([say("## Goal\n把 a.md 读完并总结。")], 10);

function streamed(message: AssistantMessage) {
  const stream = createAssistantMessageEventStream();
  stream.push({ type: "start", partial: { ...message, content: [], stopReason: "pending" } });
  if (message.stopReason === "error" || message.stopReason === "aborted") stream.push({ type: "error", reason: message.stopReason, error: message });
  else stream.push({ type: "done", reason: message.stopReason as "stop" | "length" | "toolUse", message });
  return stream;
}

/** Puts a scripted model behind the adapter: what each request sends and what each summary request asks are recorded. */
function scriptModel(adapter: PiRuntimeAdapter, replies: Script[], summaries: Script[] = [summary]) {
  const requests: AgentMessage[][] = [];
  const prompts: string[] = [];
  const models = (adapter as unknown as { catalog: { models: { streamSimple: unknown; completeSimple: unknown } } }).catalog.models;
  models.streamSimple = (_model: Model<Api>, context: Context) => {
    const next = replies.shift();
    if (!next) throw new Error("脚本里的回复已经用完");
    requests.push([...context.messages]);
    return streamed(next(context.messages));
  };
  models.completeSimple = async (_model: Model<Api>, context: Context) => {
    const next = summaries.shift();
    if (!next) throw new Error("脚本里的摘要已经用完");
    prompts.push((context.messages[0]!.content as { text: string }[])[0]!.text);
    return next(context.messages);
  };
  return { requests, prompts };
}

async function workspace(withLargeFile = false) {
  const root = await mkdtemp(path.join(os.tmpdir(), "twh-pi-context-"));
  await mkdir(path.join(root, config.paths.wiki), { recursive: true });
  await mkdir(path.join(root, config.paths.sources), { recursive: true });
  await writeFile(path.join(root, config.paths.agentInstructions), "# Demo\n");
  if (withLargeFile) await writeFile(path.join(root, config.paths.wiki, "a.md"), "# a\n\n" + "字".repeat(15_000) + "\n");
  return root;
}

async function run(adapter: PiRuntimeAdapter, root: string, prompt: string, sessionId?: string, configOverride: VaultConfig = config) {
  const events: AgentRuntimeEvent[] = [];
  const finished = new Promise<Extract<AgentRuntimeEvent, { type: "turn.completed" }>>(resolve => {
    adapter.subscribe(({ event }) => {
      events.push(event);
      if (event.type === "turn.completed") resolve(event);
    });
  });
  const input = { cwd: root, prompt, model: "global-third-party/tiny", effort: "off", mode: "write", config: configOverride, sessionId } satisfies StartAgentExecution;
  await adapter.start(input);
  return { events, final: await finished };
}

/** What each notice says, up to its numbers. */
const diagnostics = (events: AgentRuntimeEvent[]) => events.flatMap(event => event.type === "diagnostic" ? [event.message.match(/^[^（]*/)![0].slice(0, 20)] : []);
const exists = async (root: string, relative: string) => access(path.join(root, relative)).then(() => true, () => false);
const roles = (messages: AgentMessage[]) => messages.map(message => message.role);
const text = (message: AgentMessage | undefined) => JSON.stringify(message);

describe("Pi runtime with a model that runs out of context", () => {
  it("finishes a turn normally and records the whole conversation", async () => {
    const root = await workspace();
    try {
      const adapter = new PiRuntimeAdapter(root, true, [provider]);
      const { requests, prompts } = scriptModel(adapter, [() => reply([call("l1", "list_files")], 1_000, "toolUse"), () => reply([say("第一次完成。")], 1_000)]);
      const { events, final } = await run(adapter, root, "看看有哪些文件。", "session-normal");
      expect(final.outcome).toBe("completed");
      expect(final.finalAnswer).toBe("第一次完成。");
      expect(requests.map(roles)).toEqual([["system", "user"], ["system", "user", "assistant", "toolResult"]]);
      expect(prompts).toEqual([]);
      expect(events.filter(event => event.type === "diagnostic")).toEqual([]);
      const saved = await new PiSessionRepository(root).load("session-normal");
      expect(roles(saved!.messages)).toEqual(["system", "user", "assistant", "toolResult", "assistant"]);
      expect(saved).toMatchObject({ status: "completed", finalAnswer: "第一次完成。" });
      adapter.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("stops the turn at the limit, so a write the model asks for after it never happens", async () => {
    const root = await workspace();
    try {
      const adapter = new PiRuntimeAdapter(root, true, [provider]);
      const { requests, prompts } = scriptModel(adapter, [
        () => reply([call("w1", "write_file", { path: "demo/wiki/limit-1.md", content: "上限之前" })], 70_000, "toolUse"),
        // Told to wrap up, the model asks for another write anyway.
        () => reply([call("w2", "write_file", { path: "demo/wiki/limit-2.md", content: "上限之后" })], 70_000, "toolUse"),
      ], [() => reply([say("")], 10, "error", "摘要请求失败")]);
      const { events, final } = await run(adapter, root, "写两个文件。", "session-limit");
      expect(final.outcome).toBe("completed");
      expect(await exists(root, "demo/wiki/limit-1.md")).toBe(true);
      expect(await exists(root, "demo/wiki/limit-2.md")).toBe(false);
      // The first request went out as it was; the second carries the wrap-up instruction at the end.
      expect(roles(requests[0]!)).toEqual(["system", "user"]);
      expect(roles(requests[1]!)).toEqual(["system", "user", "assistant", "toolResult", "user"]);
      expect(text(requests[1]!.at(-1))).toContain("请不要再调用工具");
      expect(events.filter(event => event.type === "tool.completed")).toEqual([
        { type: "tool.completed", callId: "w1", toolName: "write_file", success: true },
        { type: "tool.completed", callId: "w2", toolName: "write_file", success: false, summary: expect.stringContaining("正在收尾，不再执行工具") },
      ]);
      // With nothing older to summarise, the guard goes straight to wrapping up.
      expect(diagnostics(events)).toEqual(["上下文已到模型上限附近"]);
      expect(events.filter(event => event.type === "assistant.message")).toEqual([{ type: "assistant.message", text: expect.stringContaining("〔系统〕本轮上下文已到模型上限"), final: false }]);
      expect(prompts).toEqual([]);
      const saved = await new PiSessionRepository(root).load("session-limit");
      expect(saved).toMatchObject({ status: "completed" });
      expect(saved!.error).toBeUndefined();
      adapter.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("has the model summarise the earlier work and goes on, keeping the transcript", async () => {
    const root = await workspace(true);
    try {
      const adapter = new PiRuntimeAdapter(root, true, [provider]);
      const { requests, prompts } = scriptModel(adapter, [
        () => reply([read("r1")], 1_000, "toolUse"),
        // The provider counts the second request at 70_000: too many tokens come from text the guard cannot drop.
        () => reply([read("r2")], 70_000, "toolUse"),
        () => reply([say("完成。")], 20_000),
      ]);
      const { events, final } = await run(adapter, root, "读 a.md 两次。", "session-summary");
      expect(final).toMatchObject({ outcome: "completed", finalAnswer: "完成。" });
      expect(requests.map(roles)).toEqual([
        ["system", "user"],
        ["system", "user", "assistant", "toolResult"],
        // The first read is gone from the request; the summary stands in for it.
        ["system", "user", "user", "assistant", "toolResult"],
      ]);
      expect(text(requests[2]![2])).toContain("更早的过程已压缩成下面的摘要");
      expect(text(requests[2]![2])).toContain("## Goal\\n把 a.md 读完并总结。");
      expect(text(requests[2]![3])).toContain('"id":"r2"');
      expect(text(requests[2]![4])).toContain("字字字字字");
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toContain('[Tool result]: {"path":"demo/wiki/a.md"');
      expect(prompts[0]).toContain("read_file(path=");
      expect(diagnostics(events)).toEqual(["上下文已到可用上限的八成", "上下文已压缩：之前 4 条消息换成了一份"]);
      // The session keeps everything that happened; only the request was shortened.
      const saved = await new PiSessionRepository(root).load("session-summary");
      expect(roles(saved!.messages)).toEqual(["system", "user", "assistant", "toolResult", "assistant", "toolResult", "assistant"]);
      expect(JSON.stringify(saved!.messages)).not.toContain("更早的过程已压缩");
      adapter.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("holds a write the model asks for after the server cut the context, then continues from a summary", async () => {
    const root = await workspace(true);
    try {
      const adapter = new PiRuntimeAdapter(root, true, [provider]);
      const { requests, prompts } = scriptModel(adapter, [
        () => reply([read("r1")], 1_000, "toolUse"),
        () => reply([read("r2")], 20_000, "toolUse"),
        // z.ai answers an oversized prompt from whatever fit: a tool call written blind.
        () => reply([call("w3", "write_file", { path: "demo/wiki/blind.md", content: "看不见上下文时写的" })], 1, "stop", undefined, 100_500),
        () => reply([call("l1", "list_files")], 1_000, "toolUse"),
        () => reply([say("恢复后完成。")], 1_000),
      ]);
      const { events, final } = await run(adapter, root, "读 a.md，再写文件。", "session-blind");
      expect(final).toMatchObject({ outcome: "completed", finalAnswer: "恢复后完成。" });
      expect(await exists(root, "demo/wiki/blind.md")).toBe(false);
      expect(events.filter(event => event.type === "tool.completed")).toEqual([
        { type: "tool.completed", callId: "r1", toolName: "read_file", success: true },
        { type: "tool.completed", callId: "r2", toolName: "read_file", success: true },
        { type: "tool.completed", callId: "w3", toolName: "write_file", success: false, summary: expect.stringContaining("截断上下文之后生成") },
        { type: "tool.completed", callId: "l1", toolName: "list_files", success: true },
      ]);
      expect(roles(requests[3]!)).toEqual(["system", "user", "user", "assistant", "toolResult", "assistant", "toolResult"]);
      expect(prompts).toHaveLength(1);
      expect(diagnostics(events)).toEqual(["模型服务端截断了上下文", "上下文已被服务端判定为过大", "上下文已压缩：之前 4 条消息换成了一份"]);
      expect(events.some(event => event.type === "assistant.message" && event.text.includes("本轮上下文已到模型上限"))).toBe(false);
      adapter.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("continues once after the provider refused a request for size", async () => {
    const root = await workspace(true);
    try {
      const adapter = new PiRuntimeAdapter(root, true, [provider]);
      const { requests, prompts } = scriptModel(adapter, [
        () => reply([read("r1")], 1_000, "toolUse"),
        () => reply([read("r2")], 20_000, "toolUse"),
        refused,
        () => reply([say("重试后完成。")], 1_000),
      ]);
      const { events, final } = await run(adapter, root, "读 a.md 两次。", "session-retry");
      expect(final).toMatchObject({ outcome: "completed", finalAnswer: "重试后完成。" });
      expect(requests.map(roles)).toEqual([
        ["system", "user"],
        ["system", "user", "assistant", "toolResult"],
        ["system", "user", "assistant", "toolResult", "assistant", "toolResult"],
        ["system", "user", "user", "assistant", "toolResult"],
      ]);
      expect(prompts).toHaveLength(1);
      expect(diagnostics(events)).toEqual(["模型服务端因为上下文过大拒绝了这次请求，", "上下文已被服务端判定为过大", "上下文已压缩：之前 4 条消息换成了一份"]);
      const saved = await new PiSessionRepository(root).load("session-retry");
      // The refused reply is not left at the end of the conversation, where nothing could continue from it.
      expect(roles(saved!.messages)).toEqual(["system", "user", "assistant", "toolResult", "assistant", "toolResult", "assistant"]);
      expect(saved!.messages.at(-1)).toMatchObject({ stopReason: "stop" });
      adapter.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails with an explanation when the request is refused again after one retry", async () => {
    const root = await workspace(true);
    try {
      const adapter = new PiRuntimeAdapter(root, true, [provider]);
      const { requests, prompts } = scriptModel(adapter, [() => reply([read("r1")], 1_000, "toolUse"), () => reply([read("r2")], 20_000, "toolUse"), refused, refused]);
      const { final } = await run(adapter, root, "读 a.md 两次。", "session-retry-twice");
      expect(final.outcome).toBe("failed");
      expect(final.error).toContain('上下文超出模型上限（窗口 100000 token）：{"code":"1261","message":"Prompt too long"}。已写入的内容都已保存；未完成的部分请在新任务里继续。');
      expect(requests).toHaveLength(4);
      expect(prompts).toHaveLength(1);
      adapter.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("gives a continued conversation this run's prompt instead of the one the transcript starts with", async () => {
    const root = await workspace();
    try {
      const adapter = new PiRuntimeAdapter(root, true, [provider]);
      const { requests } = scriptModel(adapter, [() => reply([say("第一次完成。")], 1_000), () => reply([say("第二次完成。")], 1_000)]);
      await run(adapter, root, "第一问。", "session-prompt");
      await run(adapter, root, "第二问。", "session-prompt", { ...config, validation: { commands: [["python3", "knowledge-engine/tools/validate_wiki_links.py"]] } });
      expect(requests.map(roles)).toEqual([["system", "user"], ["system", "user", "assistant", "user"]]);
      expect(text(requests[0]![0])).not.toContain("validate_wiki_links.py");
      expect(text(requests[1]![0])).toContain("python3 knowledge-engine/tools/validate_wiki_links.py");
      adapter.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("drops system messages from a saved conversation", () => {
    const saved = [
      { role: "system" as const, content: "旧提示", timestamp: 0 },
      { role: "user" as const, content: "你好", timestamp: 1 },
      { role: "system" as const, content: "", toolsAdded: [], timestamp: 2 },
      { role: "assistant" as const, api: "openai-completions" as const, provider: "p", model: "m", content: [], stopReason: "stop" as const, usage: usage(1), timestamp: 3 },
    ];
    expect(conversationMessages(saved)).toEqual([saved[1], saved[3]]);
    expect(conversationMessages(undefined)).toEqual([]);
  });
});
