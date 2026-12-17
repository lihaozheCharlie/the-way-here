import { describe, expect, test } from "vitest";
import type { StructuredCard } from "@the-way-here/shared";
import { cycleRows, cycleSegments, insightCardDetail, insightCoreJudgment, insightExcerpt, insightSectionText, mentalModelPanels, plainInsightText, presentedCard } from "./insights-model";

const card: StructuredCard = {
  id: "line",
  title: "一条主线",
  excerpt: "备用摘要",
  sections: [
    { heading: "演化脉络", body: "先走了一段弯路。" },
    { heading: "关键证据", body: "来自 [[原始记录|一次真实经历]]。" },
  ],
};

describe("insights display model", () => {
  test("cleans wiki markup without losing the readable label", () => {
    expect(plainInsightText("- 来自 [[原始记录|一次真实经历]] 和 [另一份记录](/page/record) **支持**"))
      .toBe("来自 一次真实经历 和 另一份记录 支持");
  });

  test("prefers the requested evidence section", () => {
    expect(insightCardDetail(card, ["关键证据"])).toBe("来自 一次真实经历。");
  });

  test("shows the core judgment without falling back to evidence paths", () => {
    expect(insightCoreJudgment(card)).toBe("备用摘要");
    expect(insightCoreJudgment({ ...card, sections: [...card.sections, { heading: "核心判断", body: "我会把敏感训练成判断力。" }] }))
      .toBe("我会把敏感训练成判断力。");
  });

  test("keeps excerpts bounded", () => {
    expect(insightExcerpt("一二三四五六", 4)).toBe("一二三四…");
  });

  test("separates model guidance from its calibration", () => {
    expect(mentalModelPanels("先观察现实证据。这个方法不适用于重大不可逆决定。"))
      .toEqual({ summary: "先观察现实证据。", calibration: "这个方法不适用于重大不可逆决定。" });
  });

  test("lays out a cycle as trigger, habit, cost and break", () => {
    const cycle: StructuredCard = { id: "loop", title: "一个循环", excerpt: "", sections: [
      { heading: "循环", body: "被评价 → 急着证明 → 熬夜赶工。身体撑不住。" },
      { heading: "代价", body: "睡眠越来越少。" },
    ] };
    expect(cycleSegments(cycle)).toEqual(["被评价", "急着证明", "熬夜赶工"]);
    expect(cycleRows(cycle)).toEqual([
      ["触发", "被评价"],
      ["惯性反应", "急着证明 → 熬夜赶工"],
      ["代价", "睡眠越来越少。"],
      ["有效中断", "还没有从记录里整理出这一段。"],
    ]);
    expect(cycleRows({ ...cycle, sections: [] }).map(([label, text]) => [label, text])).toEqual([
      ["触发", "还没有从记录里整理出这一段。"],
      ["惯性反应", "还没有从记录里整理出这一段。"],
      ["代价", "还没有从记录里整理出这一段。"],
      ["有效中断", "还没有从记录里整理出这一段。"],
    ]);
  });

  test("reads a cycle whose sections carry the English seed headings", () => {
    const english: StructuredCard = { id: "loop", title: "A loop", excerpt: "", sections: [
      { heading: "The loop", body: "Set a high bar → start with heat → it breaks. Later it repeats." },
      { heading: "What works and what it costs", body: "Willingness to restart is real strength." },
      { heading: "Break point", body: "Shrink the goal. Pick up from the small action." },
    ] };
    expect(cycleSegments(english)).toEqual(["Set a high bar", "start with heat", "it breaks"]);
    expect(cycleRows(english)).toEqual([
      ["触发", "Set a high bar"],
      ["惯性反应", "start with heat → it breaks"],
      ["代价", "Willingness to restart is real strength."],
      ["有效中断", "Shrink the goal. Pick up from the small action."],
    ]);
    expect(insightSectionText(english, "代价")).toBe("Willingness to restart is real strength.");
  });

  test("swaps in English sections only when the demo overlay offers them", () => {
    const chinese = { id: "wiki/01 个人主线/一条主线", title: "一条主线", excerpt: "摘要", sections: [{ heading: "核心判断", body: "早年的行动。" }] } as StructuredCard;
    const englishSections = [{ heading: "Core judgment", body: "Early action." }];
    expect(presentedCard(chinese, { sections: () => englishSections })).toEqual({ ...chinese, sections: englishSections });
    expect(presentedCard(chinese, { sections: () => undefined })).toBe(chinese);
    expect(insightCardDetail(presentedCard(chinese, { sections: () => englishSections }), ["核心判断", "Core judgment"])).toBe("Early action.");
  });
});
