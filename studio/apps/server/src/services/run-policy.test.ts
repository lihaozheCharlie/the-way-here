import path from "node:path";
import { describe, expect, it } from "vitest";
import type { VaultConfig } from "@the-way-here/shared";
import { addOutputTargetInstructions, buildRunPrompt, parseAgentOutputTarget, parseAgentQuote, parseAgentRuntimePreference, parseReasoningEffort, parseRunMode } from "./run-policy.js";

const config: VaultConfig = {
  version: 3,
  name: "演示库",
  knowledgeBaseId: "demo",
  knowledgeBases: [{ id: "demo", name: "演示库" }],
  adapter: "personal-growth",
  paths: { wiki: "vault/demo/wiki", sources: "vault/demo/sources", skills: "knowledge-engine/skills", tools: "knowledge-engine/tools", agentInstructions: "AGENTS.md" },
  views: {},
  agents: { defaultRuntime: "auto", runtimes: { codex: { enabled: true, command: "codex", transport: "stdio" }, pi: { enabled: true, providers: [] } } },
  validation: { commands: [] },
};

describe("run policy", () => {
  it("validates photo phases and never trusts a client revision token", () => {
    const target = { kind: "photo-memory", importId: "batch-1", storedPath: "sources/memory.md", label: "记忆", phase: "enrich" };
    expect(parseAgentOutputTarget({ ...target, expectedRevision: 99 })).toEqual(target);
    expect(parseAgentOutputTarget({ ...target, phase: "analyze" })).toBeUndefined();
    expect(parseAgentOutputTarget({ ...target, phase: "build" })).toBeUndefined();
    expect(parseAgentOutputTarget({ ...target, phase: "draft" })).toEqual({ ...target, phase: "draft" });
    expect(parseAgentOutputTarget({ ...target, phase: "draft", photoId: "../other" })).toBeUndefined();
    expect(parseAgentOutputTarget({ ...target, phase: "draft", photoId: "photo-2", expectedRevision: 99 })).toEqual({ ...target, phase: "draft", photoId: "photo-2" });
    expect(parseAgentOutputTarget({ ...target, storedPath: "" })).toBeUndefined();
    const prompt = addOutputTargetInstructions("看图片", parseAgentOutputTarget(target));
    expect(prompt).toContain("严格只读");
    expect(prompt).toContain("每次只问一件事");
    expect(prompt).toContain("<photo-memory>");
  });
  it("accepts only declared run modes and reasoning efforts", () => {
    expect(parseRunMode("write")).toBe("write");
    expect(parseRunMode("auto")).toBe("auto");
    expect(parseRunMode("admin")).toBeUndefined();
    expect(parseReasoningEffort("high")).toBe("high");
    expect(parseReasoningEffort("off")).toBe("off");
    expect(parseReasoningEffort("unbounded")).toBeUndefined();
    expect(parseAgentRuntimePreference("pi")).toBe("pi");
    expect(parseAgentRuntimePreference("shell")).toBeUndefined();
  });

  it("binds every prompt to one explicit knowledge base", () => {
    const prompt = buildRunPrompt("write", "更新演示内容", config);
    expect(prompt).toContain("知识库 ID：demo");
    expect(prompt).toContain("THE_WAY_HERE_KNOWLEDGE_BASE=demo");
    expect(prompt).toContain("vault/demo/wiki");
    expect(prompt).toContain(`Wiki 路径：${config.paths.wiki}\n来源路径：${config.paths.sources}\n`);
    expect(prompt).not.toContain("工作区根");
  });

  it("gives absolute content paths when the library lives under a configured content root", () => {
    const prompt = buildRunPrompt("write", "更新演示内容", { ...config, storage: { contentRoot: "/synced/library" } });
    expect(prompt).toContain(`Wiki 路径：${path.join("/synced/library", config.paths.wiki)}\n来源路径：${path.join("/synced/library", config.paths.sources)}\n`);
    expect(prompt).toContain("Skills、工具和 AGENTS.md 仍在工作区根");
    for (const entry of [config.paths.skills, config.paths.tools, config.paths.agentInstructions]) expect(prompt).toContain(entry);
  });

  it("answers casual conversation before considering knowledge work", () => {
    const prompt = buildRunPrompt("auto", "帮我处理这段经历", config);
    expect(prompt).toContain("寒暄、分享近况、表达感受或随意聊天时直接自然回应");
    expect(prompt).toContain("不要为了判断是否值得写入而读取文件");
    expect(prompt).toContain("直接在本轮完成所请求的写入");
    expect(prompt).toContain("先给草稿或不要保存时，不得写入");
    expect(prompt).not.toContain("即使用户提出整理或写入，也先回应");
    expect(prompt).toContain("回复后由独立判断任务处理");
  });

  it("accepts page-revision proposals only as read-only targets and asks for a marked edit", () => {
    const target = parseAgentOutputTarget({ kind: "page-revision", pageId: "wiki/01 主线/早年的线", label: "早年的线" });
    expect(target).toEqual({ kind: "page-revision", pageId: "wiki/01 主线/早年的线", label: "早年的线" });
    expect(parseAgentOutputTarget({ kind: "page-revision", pageId: "wiki/12 回信/今天", label: "信", baseVersionId: "original" })).toEqual({ kind: "page-revision", pageId: "wiki/12 回信/今天", label: "信", baseVersionId: "original" });
    expect(parseAgentOutputTarget({ kind: "page-revision", pageId: "", label: "早年的线" })).toBeUndefined();
    expect(parseAgentOutputTarget({ kind: "page-revision", pageId: "wiki/x", label: "x", baseVersionId: "" })).toBeUndefined();
    const prompt = addOutputTargetInstructions("用户想纠正", target);
    expect(prompt).toContain("这段对话带着用户正在读的一块内容");
    expect(prompt).toContain("不得修改任何文件");
    expect(prompt).toContain("<page-revision>");
    expect(prompt).toContain('"original"');
    expect(prompt).toContain("逐字一致");
  });

  it("validates the quoted block a conversation carries", () => {
    const quote = { kind: "line", pageId: "wiki/01 主线/早年的线", crumb: "理解自己 › 早年的线", title: "早年的线", content: "【这一句判断】先把事做完。", excerpt: "先把事做完。", segments: [{ key: "take", kind: "take", label: "这一句判断", text: "先把事做完。" }] };
    expect(parseAgentQuote(quote)).toEqual(quote);
    expect(parseAgentQuote({ ...quote, focusKey: "take" })).toEqual({ ...quote, focusKey: "take" });
    expect(parseAgentQuote({ ...quote, kind: "page" })).toBeUndefined();
    expect(parseAgentQuote({ ...quote, pageId: "" })).toBeUndefined();
    expect(parseAgentQuote({ ...quote, title: "" })).toBeUndefined();
    expect(parseAgentQuote({ ...quote, content: "x".repeat(24_001) })).toBeUndefined();
    expect(parseAgentQuote({ ...quote, segments: "none" })).toBeUndefined();
    expect(parseAgentQuote({ ...quote, segments: [{ key: "take", kind: "weird", label: "x", text: "y" }, { key: "rule", kind: "rule", label: "做法", text: "先问清楚。" }] })).toEqual({ ...quote, segments: [{ key: "rule", kind: "rule", label: "做法", text: "先问清楚。" }] });
    expect(parseAgentQuote({ ...quote, focusKey: 3 })).toBeUndefined();
    expect(parseAgentQuote({ ...quote, excerpt: undefined })).toEqual({ ...quote, excerpt: "【这一句判断】先把事做完。" });
  });

  it("accepts only complete letter-version output targets", () => {
    expect(parseAgentOutputTarget({ kind: "letter-version", pageId: "wiki/12 回信/今天", lensId: "yanni", lensName: "雅尼", label: "雅尼视角回信" })).toEqual({
      kind: "letter-version",
      pageId: "wiki/12 回信/今天",
      lensId: "yanni",
      lensName: "雅尼",
      label: "雅尼视角回信",
    });
    expect(parseAgentOutputTarget({ kind: "letter-version", pageId: "", lensId: "yanni", lensName: "雅尼", label: "雅尼视角回信" })).toBeUndefined();
    expect(parseAgentOutputTarget({ kind: "page-rewrite", pageId: "wiki/12 回信/今天" })).toBeUndefined();
  });

  it("accepts a scoped journey-report target and keeps its prompt read-only", () => {
    const target = parseAgentOutputTarget({ kind: "journey-report", importId: "batch-1", storedPath: "vault/demo/sources/消费账单/旅程.md", label: "消费旅程报告", clueId: "journey-t001" });
    expect(target).toEqual({ kind: "journey-report", importId: "batch-1", storedPath: "vault/demo/sources/消费账单/旅程.md", label: "消费旅程报告", clueId: "journey-t001" });
    const prompt = addOutputTargetInstructions("继续聊聊", target);
    expect(prompt).toContain("Wiki 只作为参考，不得修改任何文件");
    expect(prompt).toContain("<journey-report>");
    expect(prompt).toContain("第一人称");
    expect(prompt).toContain("不擅自添加时间");
    expect(prompt).toContain("每一轮都要给出完整草稿");
    expect(prompt).toContain("只围绕用户主动选择的线索 journey-t001");
    expect(prompt).toContain("不要求每轮都有问题");
    expect(prompt).toContain("没什么具体场景");
    expect(prompt).toContain("不要换一个角度继续盘问");
    expect(prompt).toContain("绝不再提问");
    expect(parseAgentOutputTarget({ kind: "journey-report", importId: "", storedPath: "sources/旅程.md", label: "报告" })).toBeUndefined();
    expect(parseAgentOutputTarget({ kind: "journey-report", importId: "batch-1", storedPath: "sources/旅程.md", label: "报告", clueId: "../other" })).toBeUndefined();
  });
});

it("validates diary dates and ignores forged identity matches from clients", () => {
  const base = { kind: "life-record", label: "随手记", originalText: "嗯，今天见到小林。" };
  expect(parseAgentOutputTarget({ ...base, diaryDate: "2026-10-16", entityLinks: [{pageId:"other/person"}] })).toEqual({ ...base, diaryDate: "2026-10-16" });
  for (const diaryDate of ["2026-02-30", "2026-13-16", "../../file", 123]) expect(parseAgentOutputTarget({ ...base, diaryDate })).toBeUndefined();
  expect(parseAgentOutputTarget({ ...base, diaryTimeZone: "invalid/zone" })).toBeUndefined();
  expect(parseAgentOutputTarget({ ...base, diaryTimeZone: "Asia/Shanghai", diaryDatePolicy: "saved-at" })).toEqual({ ...base, diaryTimeZone: "Asia/Shanghai" });
  const prompt = addOutputTargetInstructions("", parseAgentOutputTarget({ ...base, diaryDate: "2026-10-16" }));
  expect(prompt).toContain("第一人称"); expect(prompt).toContain("呃、嗯、啊");
  expect(prompt).toContain("不压缩成摘要"); expect(prompt).toContain("2026-10-16 日记");
  expect(prompt).toContain("先通读完整原话再成文");
  expect(prompt).toContain("关系证据与本轮语境共同明确指向同一人");
  expect(prompt).toContain("leader 的 leader");
});
