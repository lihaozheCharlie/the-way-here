import { describe, expect, it, vi } from "vitest";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { Api, AssistantMessage, Context, Model, Usage } from "@earendil-works/pi-ai";
import { createContextSummarizer, serializeForSummary } from "./pi-context-summary.js";

const usage = (input: number, output: number): Usage => ({ input, output, cacheRead: 0, cacheWrite: 0, totalTokens: input + output, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } });
const model: Model<Api> = {
  id: "glm", name: "glm", api: "openai-completions", provider: "zhipu", baseUrl: "https://example.invalid", reasoning: true, input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 200_000, maxTokens: 8_000,
  thinkingLevelMap: { off: null, minimal: null, low: "low", medium: null, high: "high", xhigh: null, max: "max" },
};
const plain = { ...model, reasoning: false };
const response = (stopReason: AssistantMessage["stopReason"], text = "## Goal\n做完。", errorMessage?: string): AssistantMessage => ({
  role: "assistant", api: model.api, provider: model.provider, model: model.id, timestamp: 1, stopReason, errorMessage, usage: usage(10, 5),
  content: [{ type: "text", text }],
});
const conversation: AgentMessage[] = [
  { role: "system", content: "系统提示", timestamp: 0, toolsAdded: [] },
  { role: "user", content: "用户原话", timestamp: 1 },
  { role: "assistant", api: model.api, provider: model.provider, model: model.id, timestamp: 2, stopReason: "toolUse", usage: usage(1, 1), content: [{ type: "thinking", thinking: "内心戏" }, { type: "toolCall", id: "c1", name: "read_file", arguments: { path: "vault/demo/wiki/a.md" } }] },
  { role: "toolResult", toolCallId: "c1", toolName: "read_file", content: [{ type: "text", text: "文件内容" }], isError: false, timestamp: 3 },
];

function fake(reply: AssistantMessage) {
  const completeSimple = vi.fn(async (_model: Model<Api>, _context: Context, _options?: unknown) => reply);
  return { completeSimple, models: { completeSimple } };
}

describe("Pi context summary request", () => {
  it("sends the earlier work as one message and asks for the lowest thinking level", async () => {
    const { completeSimple, models } = fake(response("stop"));
    const controller = new AbortController();
    const summarize = createContextSummarizer(models as never, model);
    expect(await summarize(conversation, undefined, controller.signal)).toEqual({ ok: true, summary: "## Goal\n做完。" });
    const [sentModel, context, options] = completeSimple.mock.calls[0]! as unknown as [Model<Api>, Context, Record<string, unknown>];
    expect(sentModel).toBe(model);
    expect(context.systemPrompt).toContain("ONLY output the structured summary");
    expect(context.messages).toHaveLength(1);
    const prompt = (context.messages[0]!.content as { text: string }[])[0]!.text;
    expect(prompt.startsWith("<conversation>\n")).toBe(true);
    expect(prompt).toContain("<conversation>\n[User]: 用户原话\n\n[Assistant tool calls]: read_file(path=\"vault/demo/wiki/a.md\")");
    expect(prompt).toContain("\n</conversation>\n\nCreate a structured context checkpoint summary");
    expect(prompt).toContain("Additional focus: 这是一次知识库任务的中途摘要");
    expect(options).toMatchObject({ signal: controller.signal, cacheRetention: "none", reasoning: "low" });
  });

  it("tells the model what the last summary said, and leaves reasoning out for a model without it", async () => {
    const { completeSimple, models } = fake(response("stop"));
    const summarize = createContextSummarizer(models as never, plain);
    await summarize(conversation.slice(1), "上次的摘要");
    const [context, options] = completeSimple.mock.calls[0]!.slice(1) as unknown as [Context, Record<string, unknown>];
    const prompt = (context.messages[0]!.content as { text: string }[])[0]!.text;
    expect(prompt.startsWith("<previous-summary>\n上次的摘要\n</previous-summary>\n\n<conversation>")).toBe(true);
    expect(prompt).toContain("carry forward everything in it that still holds");
    expect(options).not.toHaveProperty("reasoning");
  });

  it("refuses a summary that is cut off, a failed request, or anything but a summary", async () => {
    const run = (reply: AssistantMessage) => createContextSummarizer(fake(reply).models as never, model)(conversation, undefined);
    expect(await run(response("length", "## Goal\n写到一"))).toEqual({ ok: false, aborted: false, message: "摘要写到输出上限，被截断" });
    expect(await run(response("error", "", "连接超时"))).toEqual({ ok: false, aborted: false, message: "连接超时" });
    expect(await run({ ...response("stop"), content: [{ type: "toolCall", id: "c1", name: "read_file", arguments: {} }] })).toEqual({ ok: false, aborted: false, message: "模型没有只写摘要" });
    expect(await run(response("stop", "  "))).toEqual({ ok: false, aborted: false, message: "模型返回了空摘要" });
    expect(await run(response("aborted"))).toEqual({ ok: false, aborted: true, message: "已取消" });
  });

  it("reports a request that could not be sent", async () => {
    const models = { completeSimple: vi.fn(async () => { throw new Error("没有可用的 API 密钥"); }) };
    expect(await createContextSummarizer(models as never, model)(conversation, undefined)).toEqual({ ok: false, aborted: false, message: "没有可用的 API 密钥" });
  });
});

describe("Pi context summary text", () => {
  it("keeps what was said and done, without thinking, and cuts results and file contents to an excerpt", () => {
    const long = "甲".repeat(2_500);
    const text = serializeForSummary([
      conversation[0]!, conversation[1]!, conversation[2]!,
      { ...conversation[3]!, content: [{ type: "text", text: long }] },
      { role: "assistant", api: model.api, provider: model.provider, model: model.id, timestamp: 4, stopReason: "toolUse", usage: usage(1, 1), content: [{ type: "text", text: "先写入。" }, { type: "toolCall", id: "c2", name: "write_file", arguments: { path: "a.md", content: long, edits: [{ oldText: long.slice(0, 100) }] } }] },
      { role: "toolResult", toolCallId: "c2", toolName: "write_file", content: [{ type: "text", text: "sha256 不匹配" }], isError: true, timestamp: 5 },
    ] as AgentMessage[]);
    expect(text).not.toContain("内心戏");
    expect(text).not.toContain("系统提示");
    expect(text).toContain("[User]: 用户原话");
    expect(text).toContain("[Assistant]: 先写入。");
    expect(text).toContain(`[Assistant tool calls]: write_file(path="a.md", content="${"甲".repeat(2_000)}"…〔后面还有 500 字符，已省略〕, edits=[{"oldText": "${"甲".repeat(100)}"}])`);
    expect(text).toContain(`[Tool result]: ${"甲".repeat(2_000)}…〔后面还有 500 字符，已省略〕`);
    expect(text).toContain("[Tool result (error)]: sha256 不匹配");
  });

  it("does not cut an emoji in half", () => {
    const almost = "a".repeat(1_999);
    const [, excerpt] = serializeForSummary([{ ...conversation[3]!, content: [{ type: "text", text: `${almost}😀${"b".repeat(50)}` }] }]).split("[Tool result]: ");
    expect(excerpt!.startsWith(`${almost}…〔后面还有 52 字符，已省略〕`)).toBe(true);
  });
});
