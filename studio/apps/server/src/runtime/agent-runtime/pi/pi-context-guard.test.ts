import { describe, expect, it } from "vitest";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, JsonObject, Usage } from "@earendil-works/pi-ai";
import { PiContextGuard, estimateRequestTokens, retentionCut, type ContextNotice, type SummaryOutcome } from "./pi-context-guard.js";

const usage = (input: number, output = 0): Usage => ({ input, output, cacheRead: 0, cacheWrite: 0, totalTokens: input + output, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } });
const wide = (tokens: number) => "字".repeat(tokens);
const system = (text = "提示"): AgentMessage => ({ role: "system", content: text, timestamp: 0 });
const user = (text: string, timestamp = 1): AgentMessage => ({ role: "user", content: text, timestamp });
const reply = (tokens: number, timestamp = 2, calls: { id: string; name: string }[] = [], text = "好。"): AgentMessage => ({
  role: "assistant", api: "openai-completions", provider: "p", model: "m", timestamp, stopReason: "stop", usage: usage(tokens, 1),
  content: calls.length ? calls.map(call => ({ type: "toolCall", id: call.id, name: call.name, arguments: {} as JsonObject })) : [{ type: "text", text }],
});
const result = (callId: string, toolName: string, text: string, timestamp = 3, isError = false): AgentMessage => ({ role: "toolResult", toolCallId: callId, toolName, content: [{ type: "text", text }], isError, timestamp });

function setup(contextWindow: number, summarize: (head: AgentMessage[], previous?: string) => Promise<SummaryOutcome> = async () => ({ ok: true, summary: "## Goal\n做完。" })) {
  const notices: ContextNotice[] = [];
  const summarized: { head: AgentMessage[]; previous?: string }[] = [];
  const guard = new PiContextGuard(contextWindow, contextWindow / 5, async (head, previous) => {
    summarized.push({ head, previous });
    return summarize(head, previous);
  }, notice => notices.push(notice));
  return { guard, notices, summarized };
}

// Window 100_000 with 20_000 output: 80_000 usable, so results are dropped from 56_000, a summary is written from 64_000, the turn wraps up from 68_000.
const reads = (calls: string[]) => calls.map((id, index) => result(id, "read_file", wide(4_000), 3 + index));

describe("Pi context guard", () => {
  it("sends the transcript as it is while there is room", async () => {
    const { guard, notices, summarized } = setup(1_000_000);
    const transcript = [user("你好"), reply(500), result("c1", "read_file", wide(400))];
    expect(await guard.request(transcript)).toBe(transcript);
    expect(guard.tokens).toBe(501 + 400);
    expect(await guard.beforeTool()).toBeUndefined();
    expect(guard.ending()).toBeUndefined();
    expect(notices).toEqual([]);
    expect(summarized).toEqual([]);
  });

  it("leaves the oldest large results out of the request and the transcript alone", async () => {
    const { guard, notices, summarized } = setup(100_000);
    const transcript: AgentMessage[] = [
      system(), user("列出文件"),
      reply(1_000, 2, [{ id: "c1", name: "read_file" }, { id: "c2", name: "read_file" }, { id: "c3", name: "read_file" }, { id: "c4", name: "read_file" }, { id: "c5", name: "read_file" }]),
      ...reads(["c1", "c2", "c3"]),
      result("c4", "edit_file", wide(100), 6), result("c5", "write_file", wide(4_000), 7, true),
      reply(60_000, 8, [{ id: "d1", name: "read_file" }, { id: "d2", name: "read_file" }, { id: "d3", name: "read_file" }]),
      result("d1", "read_file", wide(50), 9), result("d2", "read_file", wide(50), 10), result("d3", "read_file", wide(50), 11),
    ];
    const original = [...transcript];
    const request = await guard.request(transcript);
    expect(request).not.toBe(transcript);
    expect(request).toHaveLength(transcript.length);
    for (const index of [0, 1, 2, 6, 7, 8, 9, 10, 11]) expect(request[index]).toBe(transcript[index]);
    for (const index of [3, 4, 5]) {
      expect(transcript[index]).toBe(original[index]);
      expect(request[index]).not.toBe(transcript[index]);
      expect(JSON.stringify(request[index])).toContain("这条 read_file 的结果（4000 字符）不再提供");
    }
    // 60_001 from the provider, less the three results at their upper bound, plus what came after the reply.
    expect(guard.tokens).toBe(60_001 - 3 * 4_000 + 3 * 50);
    expect(notices.map(notice => notice.level)).toEqual(["info"]);
    expect(summarized).toEqual([]);
    // What was left out once stays out, even when the provider's count of the smaller request is below the line.
    transcript.push(reply(30_000, 12, [{ id: "e1", name: "read_file" }]), result("e1", "read_file", wide(50), 13));
    const again = await guard.request(transcript);
    expect(again[3]).not.toBe(transcript[3]);
    expect(again.slice(6, 12)).toEqual(transcript.slice(6, 12));
    expect(again.slice(0, 6)).toEqual(request.slice(0, 6));
    expect(notices).toHaveLength(1);
    expect(await guard.beforeTool()).toBeUndefined();
  });

  it("replaces the earlier messages with a summary, keeping what the system and the user said", async () => {
    const { guard, notices, summarized } = setup(100_000);
    const transcript: AgentMessage[] = [
      system(), user("用户原话"),
      reply(1_000, 2, [{ id: "c1", name: "read_file" }]), result("c1", "read_file", wide(20_000), 3),
      reply(20_000, 4, [{ id: "c2", name: "read_file" }]), result("c2", "read_file", wide(20_000), 5),
      reply(70_000, 6, [], wide(30_000)),
    ];
    const request = await guard.request(transcript);
    expect(summarized).toEqual([{ head: transcript.slice(0, 6), previous: undefined }]);
    expect(request.slice(0, 2)).toEqual(transcript.slice(0, 2));
    expect(request[2]!.role).toBe("user");
    expect(JSON.stringify(request[2])).toContain("## Goal\\n做完。");
    expect(request.slice(3)).toEqual([transcript[6]]);
    expect(guard.tokens).toBeLessThan(56_000);
    expect(notices.at(-1)?.message).toContain("上下文已压缩：之前 6 条消息换成了一份摘要");

    // A reply from before the summary reported the old, larger context: it must not count any more.
    transcript.push(reply(31_000, Date.now()));
    expect(await guard.request(transcript)).toEqual([...request, transcript[7]]);
    expect(guard.tokens).toBe(31_001);
    expect(summarized).toHaveLength(1);

    // The next summary is told what the last one said.
    transcript.push(reply(70_000, Date.now(), [], wide(30_000)));
    await guard.request(transcript);
    // Only the messages kept verbatim last time are summarised now, on top of the summary already written.
    expect(summarized[1]).toEqual({ head: [transcript[6], transcript[7]], previous: "## Goal\n做完。" });
    expect(notices.filter(notice => notice.message.includes("七成"))).toEqual([]);
  });

  it("asks the model to wrap up and holds every tool once nothing brings the request down", async () => {
    const { guard, notices, summarized } = setup(100_000, async () => ({ ok: false, aborted: false, message: "模型请求失败" }));
    const transcript: AgentMessage[] = [user(wide(70_000)), reply(70_001, 2, [{ id: "c1", name: "write_file" }])];
    const request = await guard.request(transcript);
    expect(summarized).toHaveLength(1);
    expect(request.slice(0, -1)).toEqual([transcript[0], transcript[1]]);
    expect(JSON.stringify(request.at(-1))).toContain("请不要再调用工具");
    expect(await guard.beforeTool()).toEqual({ block: true, reason: expect.stringContaining("正在收尾"), terminate: true });
    expect(guard.ending()).toContain("本轮上下文已到模型上限");
    expect(notices.map(notice => notice.level)).toEqual(["info", "warning", "warning"]);
    expect(notices[1]?.message).toBe("摘要没有生成（模型请求失败）。");
    expect(notices[2]?.message).toContain("继续清理或压缩也降不下来");
    // Wrapping up is final: nothing else is summarised or appended.
    transcript.push(result("c1", "write_file", wide(10), 3));
    expect((await guard.request(transcript)).slice(0, -1)).toEqual(transcript);
    expect(summarized).toHaveLength(1);
  });

  it("holds tools written from a truncated reply, then goes on after a summary", async () => {
    const { guard, notices, summarized } = setup(100_000);
    const blind = { ...reply(1_000, 2, [{ id: "c1", name: "write_file" }]), usage: usage(100_500, 1) } as AssistantMessage;
    const transcript: AgentMessage[] = [
      system(), user("用户原话"),
      reply(1_000, 2, [{ id: "c1", name: "read_file" }]), result("c1", "read_file", wide(20_000), 3),
      reply(20_000, 4, [{ id: "c2", name: "read_file" }]), result("c2", "read_file", wide(20_000), 5),
      blind,
    ];
    expect(guard.review(blind)).toBeUndefined();
    expect(await guard.beforeTool()).toEqual({ block: true, reason: expect.stringContaining("截断上下文") });
    expect(notices).toEqual([{ level: "warning", message: expect.stringContaining("模型服务端截断了上下文（输入约 100500 token") }]);
    const request = await guard.request(transcript);
    expect(summarized).toHaveLength(1);
    expect(request.slice(0, 2)).toEqual(transcript.slice(0, 2));
    expect(await guard.beforeTool()).toBeUndefined();
    expect(guard.ending()).toBeUndefined();
    expect(notices.map(notice => notice.level)).toEqual(["warning", "info", "info"]);
    expect(notices[1]?.message).toContain("已被服务端判定为过大");
    expect(request.slice(2, 4).map(message => message.role)).toEqual(["user", "assistant"]);
  });

  it("wraps up when the provider has already refused the request and there is nothing to summarise", async () => {
    const { guard, notices, summarized } = setup(100_000, async () => ({ ok: false, aborted: true, message: "已取消" }));
    const rejected = { ...reply(1_000, 2, [{ id: "c1", name: "write_file" }]), usage: usage(100_500, 1) } as AssistantMessage;
    guard.review(rejected);
    await guard.request([user("你好"), rejected]);
    expect(await guard.beforeTool()).toMatchObject({ block: true, terminate: true });
    expect(summarized).toEqual([]);
    expect(notices.map(notice => notice.level)).toEqual(["warning", "warning"]);
    expect(notices[0]?.message).toContain("模型服务端截断了上下文");
    expect(notices[1]?.message).toContain("继续清理或压缩也降不下来");
  });

  it("acts on the provider's word alone when the window is unknown", async () => {
    const { guard, notices, summarized } = setup(0, async () => ({ ok: false, aborted: false, message: "模型请求失败" }));
    expect(guard.tokens).toBe(0);
    const transcript: AgentMessage[] = [user(wide(80_000)), reply(1_000, 2, [{ id: "c1", name: "write_file" }])];
    expect(await guard.request(transcript)).toBe(transcript);
    expect(summarized).toEqual([]);
    guard.retryAfterOverflow();
    expect((await guard.request(transcript)).slice(0, -1)).toEqual(transcript);
    expect(summarized).toHaveLength(1);
    expect(await guard.beforeTool()).toMatchObject({ block: true, terminate: true });
    expect(notices.at(-1)?.message).toContain("上下文已到模型上限附近（约 1001 token）");
  });

  it("names a rejected request and puts the failure in terms the user can act on", () => {
    const { guard } = setup(100_000);
    const refused = { ...reply(0), stopReason: "error" as const, errorMessage: '{"code":"1261","message":"Prompt too long"}' } as AssistantMessage;
    expect(guard.review(refused)).toBe("rejected");
    expect(guard.beforeTool()).resolves.toBeUndefined();
    expect(guard.explain(refused.errorMessage)).toBe('上下文超出模型上限（窗口 100000 token）：{"code":"1261","message":"Prompt too long"}。已写入的内容都已保存；未完成的部分请在新任务里继续。');
    expect(guard.explain("连接超时")).toBe("连接超时");
  });
});

describe("Pi context estimates", () => {
  it("uses the provider's count up to the last reply and an upper bound after it", () => {
    const transcript = [system(), user(wide(1_000)), reply(2_000, 2), result("c1", "read_file", `${wide(3_000)}${"a".repeat(300)}`, 3)];
    expect(estimateRequestTokens(transcript)).toBe(2_001 + 3_000 + 100);
    expect(estimateRequestTokens([user(wide(1_000))])).toBe(2_000 + 1_000);
    const failed = { ...reply(9_000, 2), stopReason: "error" as const, errorMessage: "x" } as AssistantMessage;
    expect(estimateRequestTokens([failed])).toBe(2_002);
  });

  it("cuts where a user or assistant message starts, keeping the call with a result too large to keep", () => {
    expect(retentionCut([user("你好"), reply(1, 2, [{ id: "c1", name: "read_file" }]), result("c1", "read_file", wide(40_000))], 20_000)).toBe(1);
    const steps = [user("你好")];
    for (const id of ["c1", "c2", "c3", "c4"]) steps.push(reply(1, 2, [{ id, name: "read_file" }]), result(id, "read_file", wide(5_000)));
    expect(retentionCut(steps, 12_000)).toBe(5);
    expect(retentionCut([user(wide(1)), system(), reply(1, 2, [], wide(30_000))], 20_000)).toBe(2);
    // One huge message at the cut would keep the request large, so the kept part starts after it.
    const huge = reply(1, 2, [{ id: "c1", name: "write_file" }]);
    expect(retentionCut([user("你好"), { ...huge, content: [...huge.content as never, { type: "text", text: wide(90_000) }] }, result("c1", "write_file", wide(100)), reply(1, 4), result("c2", "read_file", wide(100))], 32_000)).toBe(3);
    expect(retentionCut([user("你好"), { ...huge, content: [...huge.content as never, { type: "text", text: wide(90_000) }] }], 32_000)).toBe(1);
    expect(retentionCut([user("你好")], 20_000)).toBe(0);
    expect(retentionCut([user("你好"), reply(1), result("c1", "read_file", wide(100))], 20_000)).toBe(0);
  });
});
