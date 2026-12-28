import { describe, expect, it } from "vitest";
import type { AgentQuote, WikiRun } from "@the-way-here/shared";
import { letterRunVersions, visibleAgentAnswer } from "./model";
import { focusedSegment, letterQuote, pageTraces, personQuote, quoteChips, quoteExcerpt, quoteFollowUpPrefix, quotePrompt, quoteRequest, quoteScope, topbarAgentRequest } from "./quote";
import { REVISION_END, REVISION_START } from "./revision";

const lineQuote: AgentQuote = {
  kind: "line",
  pageId: "wiki/01 主线/早年的线",
  crumb: "理解自己 › 早年的线",
  title: "早年的线",
  content: "【早年的线】\n【这一句判断】先把事做完。\n【来龙去脉 · 早年】早年先学会做事。\n【现在的做法】先问清楚再动手。",
  excerpt: "先把事做完。",
  segments: [
    { key: "take", kind: "take", label: "这一句判断", text: "先把事做完。" },
    { key: "stage-0", kind: "stage", label: "早年", text: "早年先学会做事。" },
    { key: "rule", kind: "rule", label: "现在的做法", text: "先问清楚再动手。" },
  ],
};

function run(overrides: Partial<WikiRun>): WikiRun {
  return { id: "run-1", knowledgeBaseId: "demo", configSnapshot: {} as never, title: "处理", prompt: "p", mode: "read", status: "completed", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", events: [], approvals: [], changes: [], ...overrides };
}

describe("opening a quote conversation", () => {
  it("asks for read-only chat with a revision target pointing at this one block", () => {
    const request = quoteRequest(lineQuote, { intent: "fix", focusKey: "take" });
    expect(request).toMatchObject({
      mode: "read",
      intent: "fix",
      outputTarget: { kind: "page-revision", pageId: lineQuote.pageId, label: lineQuote.title },
      contextOverride: { scope: "理解自己 · 早年的线", title: "早年的线", pageId: lineQuote.pageId },
      quote: { ...lineQuote, focusKey: "take" },
    });
    expect(request).not.toHaveProperty("prompt");
  });

  it("uses the block in focus from the topbar and asks for a page-wide chat when there is none", () => {
    const page = { scope: "理解自己", title: "个人主线", suggestions: [] };
    expect(topbarAgentRequest(page)).toEqual({ dropQuote: true });
    expect(topbarAgentRequest({ ...page, focus: lineQuote, focusBaseVersionId: "original" })).toMatchObject({ mode: "read", intent: "chat", quote: lineQuote, outputTarget: { kind: "page-revision", pageId: lineQuote.pageId, baseVersionId: "original" } });
  });

  it("records which letter version a correction is based on; the original letter is explicit", () => {
    const letter = letterQuote({ pageId: "wiki/12 近况对话/信", title: "一封信", crumb: "近况回信 › 一封信", markdown: "# 一封信\n\n第一段。\n\n第二段。\n\n## 依据\n\n- [[某天]]：说明" });
    expect(quoteRequest(letter, { baseVersionId: "original" }).outputTarget).toMatchObject({ kind: "page-revision", baseVersionId: "original" });
    expect(quoteRequest(letter, { baseVersionId: "run-9" }).outputTarget).toMatchObject({ baseVersionId: "run-9" });
  });

  it("puts only the clicked block and the focused sentence into the background, with the boundary stated", () => {
    const prompt = quotePrompt(lineQuote, "stage-0", "chat", "当时发生了什么？");
    expect(prompt).toContain("以下"); // background marker
    expect(prompt).toContain("【正在聊的内容】");
    expect(prompt).toContain(lineQuote.content);
    expect(prompt).toContain("【此刻聚焦的一句】早年\n早年先学会做事。");
    expect(prompt).toContain("这次对话只围绕这一块内容");
    expect(prompt).toContain("不要把它所在的整页、别的主线、别的信或人物、以及整个知识库的内容拉进来");
    expect(prompt.endsWith("用户这次想说：\n当时发生了什么？")).toBe(true);

    const fix = quotePrompt(lineQuote, undefined, "fix", "我从没这么想过");
    expect(fix).toContain("按约定给出改写提议");
    expect(fix).not.toContain("【此刻聚焦的一句】");
  });

  it("reminds the Agent which block and sentence follow-ups are still about", () => {
    expect(quoteFollowUpPrefix(lineQuote, "rule", "chat")).toBe("（现在聊的是「早年的线」里的：现在的做法）");
    expect(quoteFollowUpPrefix(lineQuote, undefined, "fix")).toContain("这一轮用户想纠正");
  });

  it("shows the focused sentence or the block excerpt in the quote box", () => {
    expect(quoteExcerpt(lineQuote, "rule")).toBe("先问清楚再动手。");
    expect(quoteExcerpt(lineQuote)).toBe("先把事做完。");
    expect(focusedSegment(lineQuote, "stage-0")?.label).toBe("早年");
    expect(quoteScope(lineQuote)).toBe("理解自己 · 早年的线");
  });

  it("offers questions for the kind of sentence in focus and correction starters in fix mode", () => {
    expect(quoteChips(lineQuote, "rule", "chat")).toEqual(["这个做法我用过吗？", "能换成更小的一步吗？"]);
    expect(quoteChips(lineQuote, undefined, "chat")[0]).toBe("这条主线最关键的转折是什么？");
    expect(quoteChips(lineQuote, "take", "fix")).toEqual(["不是这样，其实", "说得太绝对了", "只是偶尔，不是一直", "时间或事实不对"]);
  });
});

describe("building the block from the page", () => {
  it("turns a letter into paragraph segments and leaves out the evidence list", () => {
    const letter = letterQuote({ pageId: "wiki/12 近况对话/信", title: "一封信", crumb: "近况回信 › 一封信", markdown: "---\ntype: wiki\n---\n# 一封信\n\n第一段写到**雨**。\n\n第二段写了[[阳台]]。\n\n## 依据\n\n- [[2026-05-29 雨天]]：证据" });
    expect(letter.content).toBe("第一段写到雨。\n\n第二段写了阳台。");
    expect(letter.segments).toEqual([
      { key: "para-1", kind: "paragraph", label: "第 1 段", text: "第一段写到雨。" },
      { key: "para-2", kind: "paragraph", label: "第 2 段", text: "第二段写了阳台。" },
    ]);
    expect(letter.excerpt).toBe("第一段写到雨。");
  });

  it("splits a person page into its sections and marks card info as read-only reference", () => {
    const person = personQuote({
      pageId: "wiki/07 人物/阿宁", title: "阿宁", crumb: "人与世界 › 阿宁", aliases: ["宁宁"], role: "家人", excerpt: "伴侣。", markdown: "# 阿宁\n\n## 核心判断\n\n长期伴侣。\n\n## 怎么认识的\n\n在南京认识。\n\n## 关联\n\n[[家庭系统]]",
    });
    expect(person.segments.map((segment) => segment.label)).toEqual(["核心判断", "怎么认识的", "关联"]);
    expect(person.content).toContain("【卡片上的信息（只读参考）】");
    expect(person.content).toContain("姓名：阿宁");
    expect(person.content).toContain("别名：宁宁");
    expect(person.content).toContain("关系角色：家人");
    expect(person.content).toContain("【人物页正文】");
    expect(person.content).toContain("【核心判断】\n长期伴侣。");
  });
});

describe("versions and traces left by corrections", () => {
  const original = "---\ntype: wiki\n---\n# 一封信\n\n你总觉得自己不够好。\n\n但你已经走了很远。\n\n## 依据\n\n- [[某天]]";
  const answer = `明白了。\n${REVISION_START}{"edits":[{"original":"你总觉得自己不够好。","revised":"你常常担心自己做得不够。"}]}${REVISION_END}`;
  const target = { kind: "page-revision" as const, pageId: "wiki/12 近况对话/信", label: "一封信", baseVersionId: "original" };
  const adopted = run({ id: "rev-1", outputTarget: target, result: { finalAnswer: answer, revision: { decision: "adopted", at: "2026-12-02T00:00:00Z" } } });

  it("adds an adopted correction as a new version without touching the original letter", () => {
    const versions = letterRunVersions([adopted], target.pageId, original);
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ id: "rev-1", label: "按你的说法修正", lensName: "" });
    expect(versions[0]!.markdown).toContain("你常常担心自己做得不够。");
    expect(versions[0]!.markdown).not.toContain("你总觉得自己不够好。");
    expect(original).toContain("你总觉得自己不够好。");
    expect(letterRunVersions([{ ...adopted, result: { ...adopted.result, revision: { decision: "kept", at: "x" } } }], target.pageId, original)).toEqual([]);
    expect(letterRunVersions([{ ...adopted, result: { ...adopted.result, revision: { decision: "undone", at: "x" } } }], target.pageId, original)).toEqual([]);
  });

  it("keeps the revision block out of the answer the user reads", () => {
    expect(visibleAgentAnswer(answer, target)).toBe("明白了。");
  });

  it("bases a second correction on the version it was made against", () => {
    const second = run({ id: "rev-2", createdAt: "2026-12-03T00:00:00Z", outputTarget: { ...target, baseVersionId: "rev-1" }, result: { finalAnswer: `${REVISION_START}{"edits":[{"original":"但你已经走了很远。","revised":"但你已经走了很长一段路。"}]}${REVISION_END}`, revision: { decision: "adopted", at: "2026-12-03T00:00:00Z" } } });
    const versions = letterRunVersions([adopted, second], target.pageId, original);
    expect(versions).toHaveLength(2);
    expect(versions[1]!.markdown).toContain("你常常担心自己做得不够。");
    expect(versions[1]!.markdown).toContain("但你已经走了很长一段路。");
  });

  it("marks corrected lines and doubtful lines on the page, mapped to the quote segment", () => {
    const page = "---\ntype: wiki\n---\n# 早年的线\n\n## 核心判断\n\n先把手上的事做完。\n\n## 操作规则\n\n先问清楚再动手。";
    const segments = [{ key: "take", kind: "take" as const, label: "这一句判断", text: "先把事做完。" }, { key: "rule", kind: "rule" as const, label: "现在的做法", text: "先问清楚再动手。" }];
    const keepRun = run({ id: "rev-2", outputTarget: { kind: "page-revision", pageId: "wiki/01 主线/早年的线", label: "早年的线" }, result: { finalAnswer: `${REVISION_START}{"edits":[{"original":"先问清楚再动手。","revised":"先观察再动手。"}]}${REVISION_END}`, revision: { decision: "kept", at: "2026-12-02T00:00:00Z" } } });
    const traces = pageTraces([run({ id: "rev-1", outputTarget: { kind: "page-revision", pageId: "wiki/01 主线/早年的线", label: "早年的线" }, result: { finalAnswer: `${REVISION_START}{"edits":[{"original":"先把事做完。","revised":"先把手上的事做完。"}]}${REVISION_END}`, revision: { decision: "adopted", at: "2026-12-01T00:00:00Z" } } }), keepRun], "wiki/01 主线/早年的线", page, segments);
    expect(traces.map((trace) => [trace.type, trace.key, trace.line])).toEqual([["rev", "take", 8], ["doubt", "rule", 12]]);
    // 页面后来被改得找不到原句时，旧痕迹不再显示。
    expect(pageTraces([keepRun], "wiki/01 主线/早年的线", page.replace("先问清楚再动手。", "已经改写了。"), segments)).toEqual([]);
  });
});
