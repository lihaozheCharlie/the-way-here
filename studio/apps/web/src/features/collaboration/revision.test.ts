import { describe, expect, it } from "vitest";
import { applyRevisionEdits, blockStartLine, locateInMarkdown, parseRevisionEdits, REVISION_END, REVISION_START, stripRevisionBlock, textDiff } from "./revision";

const answer = `明白了，你的说法更准确。\n\n${REVISION_START}{"edits":[{"original":"其实是别人推着我才开始的。","revised":"其实是我自己决定要开始的。","reason":"说清是自己选的"}]}${REVISION_END}`;

describe("revision proposals", () => {
  it("reads the edits and hides the marked block from the visible answer", () => {
    expect(parseRevisionEdits(answer)).toEqual([{ original: "其实是别人推着我才开始的。", revised: "其实是我自己决定要开始的。", reason: "说清是自己选的" }]);
    expect(stripRevisionBlock(answer)).toBe("明白了，你的说法更准确。");
  });

  it("accepts a fenced JSON block and drops empty or unchanged edits", () => {
    const fenced = `${REVISION_START}\`\`\`json\n{"edits":[{"original":"旧说法。","revised":"新说法。"},{"original":"同一句。","revised":"同一句。"},{"original":"","revised":"空原文"}]}\n\`\`\`${REVISION_END}`;
    expect(parseRevisionEdits(fenced)).toEqual([{ original: "旧说法。", revised: "新说法。" }]);
  });

  it("returns nothing when the model did not propose a usable revision", () => {
    expect(parseRevisionEdits("只是聊聊，没有改动。")).toBeUndefined();
    expect(parseRevisionEdits(`${REVISION_START}{not json}${REVISION_END}`)).toBeUndefined();
    expect(parseRevisionEdits(`${REVISION_START}{"edits":[]}${REVISION_END}`)).toBeUndefined();
    expect(parseRevisionEdits(`${REVISION_START}{"edits":[{"original":"只有原文"}]}${REVISION_END}`)).toBeUndefined();
  });

  it("hides a half-streamed opening marker", () => {
    expect(stripRevisionBlock("先说这一句 <page-rev")).toBe("先说这一句");
    expect(stripRevisionBlock(`先说这一句${REVISION_START}{"edits":[]`)).toBe("先说这一句");
  });
});

describe("placing edits in the page markdown", () => {
  const page = [
    "---",
    'type: "wiki"',
    "---",
    "# 标题",
    "",
    "## 核心判断",
    "",
    "我在把行动的理由，从**让别人认可**，慢慢换成[[手里有选择]]。",
    "",
    "## 操作规则",
    "",
    "- 先问现在要完成的实际任务是什么。",
    "- 再决定下一步。",
    "",
  ].join("\n");

  it("finds what the reader sees even when the page adds emphasis, links or bullets", () => {
    const lead = locateInMarkdown(page, "从让别人认可，慢慢换成手里有选择")!;
    expect(page.slice(lead.start, lead.end)).toBe("从**让别人认可**，慢慢换成[[手里有选择]]");
    const rule = locateInMarkdown(page, "先问现在要完成的实际任务是什么。")!;
    expect(page.slice(rule.start, rule.end)).toBe("先问现在要完成的实际任务是什么。");
    expect(locateInMarkdown(page, "页面里没有这一句")).toBeUndefined();
  });

  it("takes whole links and bold markers when the replaced sentence includes them", () => {
    const changed = applyRevisionEdits(page, [{ original: "从让别人认可，慢慢换成手里有选择。", revised: "从自己的判断出发。" }]);
    expect(changed.failed).toEqual([]);
    expect(changed.markdown).toContain("我在把行动的理由，从自己的判断出发。");
    expect(changed.markdown).not.toContain("**");
    expect(changed.markdown).not.toContain("[[");
  });

  it("rewrites only the body, keeps the properties, and reports edits it cannot place", () => {    const edits = [{ original: "先问现在要完成的实际任务是什么。", revised: "先停一下，问现在要完成的实际任务是什么。" }, { original: "不存在的句子", revised: "改不了" }];
    const changed = applyRevisionEdits(page, edits);
    expect(changed.failed).toEqual([1]);
    expect(changed.markdown.startsWith('---\ntype: "wiki"\n---\n')).toBe(true);
    expect(changed.markdown).toContain("- 先停一下，问现在要完成的实际任务是什么。");
    expect(changed.markdown).not.toContain("不存在的句子");
    const back = applyRevisionEdits(changed.markdown, [edits[0]!], true);
    expect(back.failed).toEqual([]);
    expect(back.markdown).toBe(page);
  });

  it("tells which line a match is on", () => {
    expect(blockStartLine(page, page.indexOf("先问"))).toBe(12);
    expect(blockStartLine(page, page.indexOf("再决定"))).toBe(13);
    expect(blockStartLine(page, page.indexOf("我在把"))).toBe(8);
  });

  it("marks the changed middle of a sentence", () => {
    expect(textDiff("我在把理由换成手里有选择。", "我在把理由换成自己的选择。")).toEqual({ prefix: "我在把理由换成", removed: "手里有", added: "自己的", suffix: "选择。" });
    expect(textDiff("同一句。", "同一句。")).toEqual({ prefix: "同一句。", removed: "", added: "", suffix: "" });
  });
});
