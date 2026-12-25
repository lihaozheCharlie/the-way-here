import { describe, expect, test, vi } from "vitest";

// 本机日历日：文件修改时间是 UTC 时刻，页面上要按这台电脑的日期显示。
const localDay = (iso: string) => { const date = new Date(iso); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; };
import type { StructuredCard, WikiPage, WikiPageSummary } from "@the-way-here/shared";
import { translate } from "../../shared/i18n";
import { buildInsightModel, cycleFlow, cycleRows, cycleSegments, classifySection, evidenceRange, firstPoint, INSIGHT_KINDS, insightCardDetail, insightExcerpt, insightSectionText, kindName, kindQuestion, mentalModelPanels, plainInsightText, presentInsightCards, type ModelCard, presentedCard, readingParts, relationLabel, spanPosition, spanText, stageReading, storedReading, clearReading } from "./insights-model";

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

const href = (id: string) => `/page/${id.split("/").map(encodeURIComponent).join("/")}`;
const ids = {
  early: "wiki/01 主线/早年的线", late: "wiki/01 主线/后来的线", byRecord: "wiki/01 主线/只有记录日期的线", undated: "wiki/01 主线/没有日期的线",
  pushed: "wiki/04 循环/被牵到的循环", looseCycle: "wiki/04 循环/没人牵的循环",
  held: "wiki/06 系统/落在这里的系统", looseSystem: "wiki/06 系统/没人牵的系统",
  looseModel: "wiki/09 模型/没人牵的模型", overview: "wiki/09 模型/模型总览",
};
const summary = (id: string, extra: Partial<WikiPageSummary> = {}): WikiPageSummary => ({ id, relativePath: `${id}.md`, title: id.split("/").at(-1)!, category: "personal-lines", aliases: [], tags: [], locations: [], sources: [], excerpt: "", modifiedAt: "2026-01-01T00:00:00.000Z", isSource: false, ...extra });
const longProse = "这一段是成段的叙述，".repeat(22);
const make = (id: string, title: string, sections: Array<[string, string]>): StructuredCard => ({ id, title, excerpt: `${title}的摘要`, sections: sections.map(([heading, body]) => ({ heading, body })) });
const empty = { cycle: [] as StructuredCard[], system: [] as StructuredCard[], model: [] as ModelCard[] };
const cards = {
  line: [
    make(ids.early, "早年的线", [
      ["核心判断", "先把事做完。\n\n后来学会先问。"],
      ["演化脉络", longProse],
      ["操作规则", "- 先问清楚\n- 再动手\n- 留出复核"],
      ["关键证据", `来自 [一段记录](${href("sources/日记/2003.04.05")}) 和 [一个阶段](${href("wiki/02 阶段/某个阶段")})。`],
      ["关联页面", `[被牵到的循环](${href(ids.pushed)}) · [被牵到的循环](${href(ids.pushed)}) · [早年的线](${href(ids.early)})`],
    ]),
    make(ids.late, "后来的线", [["核心判断", "慢慢来。"], ["关联页面", `[落在这里的系统](${href(ids.held)})`]]),
    make(ids.byRecord, "只有记录日期的线", [["核心判断", "还在看。"], ["关键证据", `[一段记录](${href("sources/日记/2005.03.04")})`]]),
    make(ids.undated, "没有日期的线", [["核心判断", "还在看。"]]),
  ],
  cycle: [
    make(ids.pushed, "被牵到的循环", [
      ["循环定义", "一被评价就急着证明。"],
      ["触发", "- 被评价\n- 被比较"],
      ["惯性反应", "- 熬夜赶工\n- 不敢求助"],
      ["代价", "睡眠越来越少。"],
      ["中断点", "先停十分钟，再决定做不做。"],
    ]),
    make(ids.looseCycle, "没人牵的循环", [["循环定义", "立了志又放下。"], ["触发", "- 定下大目标"], ["中断点", "把目标缩到今晚能做完。"]]),
  ],
  system: [make(ids.held, "落在这里的系统", [["当前定义", "注意力是有限的。"]]), make(ids.looseSystem, "没人牵的系统", [["当前定义", "家是后盾。"]])],
  model: [{ ...make(ids.looseModel, "没人牵的模型", [["模型定义", "先看证据。"], ["它解释什么", `[被牵到的循环](${href(ids.pushed)})`]]), pageId: ids.looseModel }],
};
const pages: WikiPageSummary[] = [
  summary(ids.early, { start: "2001-02-03", end: "2010-05-06" }),
  summary(ids.late, { start: "2011-07-08", end: "2020-09-01", modifiedAt: "2026-02-01T00:00:00.000Z" }),
  summary(ids.byRecord, { end: "2026-12-20" }),
  summary(ids.undated),
  summary(ids.pushed, { start: "2005-03-04", end: "2006-03-04" }),
  summary(ids.looseCycle, { start: "2005-03-04", end: "2005-03-04", modifiedAt: "2026-03-01T00:00:00.000Z" }),
  summary(ids.held),
  summary(ids.looseSystem, { modifiedAt: "2025-01-01T00:00:00.000Z" }),
  summary("wiki/02 阶段/某个阶段", { title: "某个阶段" }),
  summary("wiki/07 人物/同名", { title: "同名" }),
  summary("wiki/07 人物/城市/同名", { title: "同名" }),
];
const scroll = buildInsightModel(cards, pages);
const named = (title: string) => scroll.all.find((insight) => insight.title === title)!;

describe("insight scroll model", () => {
  test.each([
    ["核心判断", "verdict"], ["Core judgment", "verdict"], ["循环定义", "verdict"], ["Current definition", "verdict"], ["模型定义", "verdict"], ["模型说明", "verdict"], ["About this model", "verdict"], ["30 年目标校准", "verdict"],
    ["关联页面", "links"], ["Related", "links"], ["Links", "links"], ["相关", "links"], ["延伸阅读", "links"],
    ["相关循环", "narrative"], ["相关的反例", "narrative"], ["相关阶段", "narrative"], ["Related threads", "narrative"], ["相关证据", "evidence"],
    ["关键证据", "evidence"], ["Key evidence", "evidence"], ["相关证据", "evidence"], ["新证据", "evidence"], ["参考资料", "evidence"], ["References", "evidence"],
    ["中断点", "action"], ["Break point", "action"], ["操作规则", "action"], ["Operating rule", "action"], ["行动规则", "action"], ["代价与中断", "action"],
    ["修正动作", "action"], ["下一步要求", "action"], ["当前验收标准", "action"], ["每日可执行版本", "action"], ["Corrections", "action"], ["Next steps", "action"],
    ["判断标准", "verdict"], ["模型说明", "verdict"],
    ["使用说明", "narrative"], ["变化说明", "narrative"], ["结构说明", "structure"], ["代价说明", "structure"],
    ["循环", "structure"], ["The loop", "structure"], ["有效部分与代价", "structure"], ["What works and what costs", "structure"], ["当前状态与约束", "structure"], ["Current state and constraints", "structure"],
    ["边界与反例", "structure"], ["Boundaries and counterexamples", "structure"], ["适用条件", "structure"], ["When it applies", "structure"], ["主要风险", "structure"], ["What it explains", "structure"],
    ["当前状态面板", "structure"], ["Habitual reaction", "structure"], ["Everyday routines", "narrative"],
    ["演化脉络", "narrative"], ["How it evolved", "narrative"],
  ])("classifies the section %s as %s", (heading, role) => {
    expect(classifySection(heading)).toBe(role);
  });

  test("orders threads by when their records start, the rest by what changed last, and leaves threads without any date for the end", () => {
    expect(scroll.lines.map((line) => line.title)).toEqual(["早年的线", "只有记录日期的线", "后来的线", "没有日期的线"]);
    expect(scroll.ofKind.cycle.map((cycle) => cycle.title)).toEqual(["没人牵的循环", "被牵到的循环"]);
    expect(scroll.all.map((insight) => insight.title)).toEqual(["早年的线", "只有记录日期的线", "后来的线", "没有日期的线", "没人牵的循环", "被牵到的循环", "落在这里的系统", "没人牵的系统", "没人牵的模型"]);
  });

  test("hangs loops, systems and models under the threads that reach them and lists the rest as leftovers", () => {
    expect([...scroll.attached].sort()).toEqual([ids.pushed, ids.held].sort());
    expect(scroll.leftover.map((insight) => insight.title)).toEqual(["没人牵的循环", "没人牵的系统", "没人牵的模型"]);
    expect(named("早年的线").links).toEqual({ line: [], cycle: [ids.pushed], system: [], model: [] });
    expect(named("后来的线").links.system).toEqual([ids.held]);
    expect([...scroll.linkedTo.get(ids.pushed)!].sort()).toEqual([ids.early, ids.looseModel].sort());
  });

  test("collects the pages a judgment points at that are not judgments, with the date written in the link or the address", () => {
    expect(named("早年的线").sources).toEqual([
      { id: "sources/日记/2003.04.05", label: "一段记录", date: "2003-04-05", when: "2003.04.05" },
      { id: "wiki/02 阶段/某个阶段", label: "一个阶段", date: "", when: "" },
    ]);
    expect(evidenceRange(named("早年的线"))).toEqual({ from: "2003-04-05", to: "2003-04-05" });
    const only = (title: string, body: string) => buildInsightModel({ line: [make("l", title, [["关键证据", body]])], ...empty }, undefined).ofKind.line[0]!;
    expect(only("线", ["2005.13.04", "2005.03.32", "2003.04.05", "2005-3-4"].map((date, at) => `[记${at}](${href(`sources/日记/${date}`)})`).join(" ")).sources.map((source) => source.date))
      .toEqual(["", "", "2003-04-05", "2005-03-04"]);
    expect(only("线", `[2005.03.04 一段记录](${href("sources/日记/没有日期")})`).sources[0]).toMatchObject({ date: "2005-03-04", when: "2005.03.04" });
    expect(only("线", `[一页](${href("wiki/记录/2026年9月20日 一页")})`).sources[0]).toMatchObject({ date: "2026-09-20", when: "2026年9月20日" });
    expect(only("线", `[原文](${href("sources/日记/2005.03.04")}) · [同一页](${href("sources/日记/2005.03.04")})`).sources).toHaveLength(1);
  });

  test("reads the dates and the update day off the page index, the update day off the card first", () => {
    expect(named("早年的线")).toMatchObject({ start: "2001-02-03", end: "2010-05-06", updatedAt: "2026-01-01" });
    expect(buildInsightModel({ line: [make("l", "线", [])], ...empty }, [summary("l", { start: "2003.04.05", end: "2003年4月5日" })]).ofKind.line[0]).toMatchObject({ start: "2003-04-05", end: "2003-04-05" });
    const written = { ...make("l", "线", []), updatedAt: "2026.12.20" };
    expect(buildInsightModel({ line: [written], ...empty }, [summary("l")]).ofKind.line[0]!.updatedAt).toBe("2026-12-20");
    const lateNight = buildInsightModel({ line: [make("l", "线", [])], ...empty }, [summary("l", { modifiedAt: "2026-12-24T18:30:00.000Z" })]).ofKind.line[0]!.updatedAt;
    expect(lateNight).toBe(localDay("2026-12-24T18:30:00.000Z"));
    // 接口给卡片的 updatedAt 就是页面属性的 end，写法不一定是 YYYY-MM-DD。
    const byMonth = buildInsightModel({ ...empty, line: [], system: [{ ...make("a", "甲", []), updatedAt: "2026.9.20" }, { ...make("b", "乙", []), updatedAt: "2026-12-01" }] }, undefined).ofKind.system;
    expect(byMonth.map((item) => item.title)).toEqual(["乙", "甲"]);
  });

  test("falls back to the earliest and latest dated record a judgment points at when its page carries only an update day", () => {
    expect(named("只有记录日期的线")).toMatchObject({ start: "2005-03-04", end: "2005-03-04" });
    expect(named("落在这里的系统")).toMatchObject({ start: undefined, end: undefined });
    const bare = buildInsightModel(cards, undefined);
    expect(bare.lines.map((line) => [line.title, line.start])).toEqual([["早年的线", "2003-04-05"], ["只有记录日期的线", "2005-03-04"], ["后来的线", undefined], ["没有日期的线", undefined]]);
    expect(bare.span.from).toBeCloseTo(2003 + 3 / 12, 8);
    expect(bare.span.to).toBeCloseTo(2005 + 2 / 12 + 1 / 12, 8);
  });

  test("puts the whole timeline under the earliest start and a month past the latest end", () => {
    expect(scroll.span.from).toBeCloseTo(2001 + 1 / 12, 8);
    expect(scroll.span.to).toBeCloseTo(2020.75, 8);
    expect(spanPosition("2001-02-03", scroll.span)).toBe(0);
    expect(spanPosition("2011-07-08", scroll.span)).toBeCloseTo(125 / 12 / (59 / 3), 6);
    expect(spanPosition("2020-09-01", scroll.span)).toBeCloseTo(235 / 12 / (59 / 3), 6);
    expect(spanPosition("2026-01-01", scroll.span)).toBe(1);
    expect(spanPosition(undefined, scroll.span)).toBe(0);
    expect(spanText(named("早年的线"))).toBe("记录跨 2001 — 2010");
    expect(spanText(named("没人牵的循环"))).toBe("2005 年的记录");
    expect(spanText(named("只有记录日期的线"))).toBe("2005 年的记录");
    expect(spanText(named("没有日期的线"))).toBe("");
    expect(spanText(named("落在这里的系统"))).toBe("");
  });

  test("leads with the first paragraph of the judgment and falls back to the card excerpt", () => {
    expect(named("早年的线").verdict).toBe("先把事做完。");
    expect(named("早年的线").lead?.heading).toBe("核心判断");
    expect(named("早年的线").chars).toBe(named("早年的线").sections.reduce((total, section) => total + section.chars, 0));
    expect(buildInsightModel({ line: [make("l", "没有结论小节", [["演化脉络", "只有叙述。"]])], ...empty }, undefined).ofKind.line[0]!.verdict).toBe("只有叙述。");
    expect(buildInsightModel({ line: [make("l", "没有小节", [])], ...empty }, undefined).ofKind.line[0]!.verdict).toBe("没有小节的摘要");
  });

  test("drops a links section that is only a list, and keeps the words around its links under the full story", () => {
    const withLinks = (body: string) => buildInsightModel({ line: [make("l", "线", [["核心判断", "先看。"], ["关联页面", body]])], ...empty }, undefined).ofKind.line[0]!;
    const list = withLinks(`- [甲](${href("wiki/04 循环/甲")})\n- [乙](${href("wiki/04 循环/乙")})\n- [丙](${href("wiki/04 循环/丙")})`);
    expect(list.sections.map((section) => section.role)).toEqual(["verdict", "links"]);
    expect(readingParts(list).story).toEqual([]);
    // 链接后面跟着解释：这些字要留在「展开叙述」里；被链到的循环在卡片里，链接照常变成线索。
    const explained = buildInsightModel({
      line: [make("l", "线", [["核心判断", "先看。"], ["关联页面", `- [甲](${href("wiki/04 循环/甲")})：每逢年底复盘就出现，因为把别人的评价当成了自己的标准。\n- [乙](${href("wiki/04 循环/乙")})：和它前后脚出现。`]])],
      cycle: [make("wiki/04 循环/甲", "甲", []), make("wiki/04 循环/乙", "乙", [])], system: [], model: [],
    }, undefined).ofKind.line[0]!;
    expect(explained.sections.map((section) => section.role)).toEqual(["verdict", "narrative"]);
    expect(readingParts(explained).story.map((section) => section.heading)).toEqual(["关联页面"]);
    expect(explained.links.cycle).toEqual(["wiki/04 循环/甲", "wiki/04 循环/乙"]);
  });

  test("keeps the start a page wrote even when it wrote no end", () => {
    // 两条线起点相同，先后的次序由标题决定，所以按 id 取，不靠位置。
    const { byId } = buildInsightModel({ ...empty, line: [
      make("s", "只有起点", [["关键证据", `[一段](${href("sources/日记/2018.06.07")})`]]),
      make("n", "没有记录", []),
    ] }, [summary("s", { start: "2010-09-01" }), summary("n", { start: "2010-09-01" })]);
    expect(byId.get("s")).toMatchObject({ start: "2010-09-01", end: "2018-06-07" });
    expect(byId.get("n")).toMatchObject({ start: "2010-09-01", end: "2010-09-01" });
  });

  test("says where a judgment can be read in place", () => {
    expect([...scroll.hosts]).toEqual([...scroll.lines.map((line) => line.id), ...scroll.leftover.map((item) => item.id)]);
    expect(scroll.hosts.has(ids.pushed)).toBe(false);
  });

  test("keeps a model page that has no sections, to be filled from the whole page like the other kinds", () => {
    const demo = { sections: () => undefined, heading: () => "", title: (value: string) => value, excerpt: (_id: string, value: string) => value, englishDocument: () => undefined };
    const bare = presentInsightCards({ lines: [], cycles: [], systems: [], modelCards: [make("m", "没有小节的模型", []), make("wiki/09 模型/思维模型总览", "思维模型总览", [])], demo })!;
    expect(bare.model.map((item) => [item.id, item.pageId, item.sections.length])).toEqual([["m", "m", 0]]);
  });

  test("splits a judgment into a lead, short skeleton blocks, folded prose and evidence", () => {
    const line = readingParts(named("早年的线"));
    expect(line.lead?.heading).toBe("核心判断");
    expect(line.blocks.map((part) => [part.section.heading, part.wide, part.folded])).toEqual([["操作规则", false, false]]);
    expect(line.story.map((section) => section.heading)).toEqual(["演化脉络"]);
    expect(line.evidence.map((section) => section.heading)).toEqual(["关键证据"]);

    const mixed = buildInsightModel({ line: [], ...empty, cycle: [make("c", "混合的循环", [
      ["循环定义", "定义。"],
      ["代价", longProse],
      ["触发", "- 甲\n- 乙"],
      ["组成", "| 项 | 说明 |\n| --- | --- |\n| 甲 | 一 |"],
      ["中断点", `- ${"做".repeat(400)}\n- ${"做".repeat(400)}`],
    ])] }, undefined).ofKind.cycle[0]!;
    const parts = readingParts(mixed);
    expect(parts.blocks.map((part) => [part.section.heading, part.wide, part.folded])).toEqual([["触发", false, false], ["组成", true, true], ["中断点", true, true]]);
    expect(parts.story.map((section) => section.heading)).toEqual(["代价"]);
  });

  test("takes the first readable point out of a section", () => {
    expect(firstPoint("- 被评价\n- 被比较\n- 被比较\n- 多出来的一条")).toBe("被评价、被比较、被比较");
    expect(firstPoint("常见的情况有：\n- 熬夜赶工到凌晨还不肯求助")).toBe("熬夜赶工到凌晨还不肯求助");
    expect(firstPoint("常见的情况有：\n- 熬夜赶工\n- 不敢求助")).toBe("熬夜赶工、不敢求助");
    expect(firstPoint("- 这一条比八个字长得多\n- 短")).toBe("这一条比八个字长得多");
    expect(firstPoint("一被评价就急着证明。后面的解释不取。")).toBe("一被评价就急着证明");
    expect(firstPoint("先停十分钟。")).toBe("先停十分钟");
    expect(firstPoint("## 小标题\n| 表头 |\n正文第一行。")).toBe("正文第一行");
    expect(firstPoint("")).toBe("");
    expect(firstPoint("甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉", 12)).toBe("甲乙丙丁戊己庚辛壬癸子丑…");
    expect(firstPoint("先把手里的事放一放，再决定下一步", 10)).toBe("先把手里的事放一放…");
    // 额度按份量算：英文一句话的字符数是中文的三倍多，截在同一个意思的长度上。
    expect(firstPoint("Ask first what the actual task is, then separate the facts that can improve from the part that only re-proves you in your head.", 18)).toBe("Ask first what the actual task is, then separate the facts that can…");
  });

  test("lays out a loop as its steps and the place to break it", () => {
    expect(cycleFlow(named("被牵到的循环"))).toEqual({ steps: ["被评价、被比较", "熬夜赶工、不敢求助"], brk: "先停十分钟，再决定做不做" });
    const english = buildInsightModel({ line: [], ...empty, cycle: [make("c", "A loop", [
      ["Loop definition", "A loop."],
      ["The loop", "Set a high bar → start with heat → it breaks. Later it repeats."],
      ["What works and what costs", "Willingness to restart is real strength."],
      ["Break point", "Shrink the goal. Pick up from the small action."],
    ])] }, undefined).ofKind.cycle[0]!;
    expect(cycleFlow(english)).toEqual({ steps: ["Set a high bar", "start with heat", "it breaks"], brk: "Shrink the goal" });
    const chained = buildInsightModel({ line: [], ...empty, cycle: [make("c", "写成一条链的循环", [
      ["循环定义", "定得太高，摔得很重。"],
      ["循环", "定下高目标 → 热情启动 → 日常中断 → 自责 → 再定一个更高的目标。大学日记里已有这个模式。"],
      ["代价", "睡眠变少。"],
      ["中断点", "把目标缩成普通日子也能做的动作。"],
    ])] }, undefined).ofKind.cycle[0]!;
    expect(cycleFlow(chained)).toEqual({ steps: ["定下高目标", "热情启动", "日常中断", "自责", "再定一个更高的目标"], brk: "把目标缩成普通日子也能做的动作" });
    const prose = buildInsightModel({ line: [], ...empty, cycle: [make("c", "A loop in prose", [
      ["Loop definition", "A loop."],
      ["Triggers", "Being ranked or compared in public, in a class or a team."],
      ["Break point", "Shrink the goal."],
    ])] }, undefined).ofKind.cycle[0]!;
    expect(cycleFlow(prose)).toEqual({ steps: ["Being ranked or compared in public, in a class or a team"], brk: "Shrink the goal" });
    // 英文的流程小节字符数过两百，份量却不大：照常当骨架块，不该被当成成段长文折进叙述。
    const longer = buildInsightModel({ line: [], ...empty, cycle: [make("c", "A loop in a longer voice", [
      ["Loop definition", "A loop."],
      ["The loop", "Set a high bar for yourself → start with heat → everyday execution breaks → self-blame → set a bigger goal. The pattern is already in the college diary and keeps recurring in habits and how work gets done."],
      ["What works and what it costs", "Willingness to restart is real strength. Self-blame turns “the method needs adjusting” into “I am not good enough”, which costs sleep and makes the next start heavier than it needs to be."],
      ["Break point", "Ask first what the actual task is, then separate the facts that can improve from the part that only re-proves you in your head."],
    ])] }, undefined).ofKind.cycle[0]!;
    expect(readingParts(longer).blocks.map((part) => [part.section.heading, part.wide, part.folded])).toEqual([["The loop", false, false], ["What works and what it costs", false, false], ["Break point", false, false]]);
    expect(cycleFlow(longer)).toEqual({ steps: ["Set a high bar for yourself", "start with heat", "everyday execution breaks", "self-blame", "set a bigger goal"], brk: "Ask first what the actual task is, then separate the facts that can improve from the part that only re-proves you in your head" });
    // 句号后面跟着引号也算句末，不然英文的链会把下一句整个吞进最后一步。
    const quoted = buildInsightModel({ line: [], ...empty, cycle: [make("c", "A quoted loop", [
      ["Loop definition", "A loop."],
      ["The loop", 'Public ranking → rush to prove yourself → attention shifts to "how others see me." This thread shows up early.'],
      ["Break point", 'Ask first: "What is the actual task to finish now?" Then separate the facts.'],
    ])] }, undefined).ofKind.cycle[0]!;
    expect(cycleFlow(quoted)).toEqual({ steps: ["Public ranking", "rush to prove yourself", 'attention shifts to "how others see me."'], brk: 'Ask first: "What is the actual task to finish now?"' });
    expect(cycleFlow(buildInsightModel({ line: [], ...empty, cycle: [make("c", "带引号的中文", [["循环", "定目标 → 熬夜 → 自责“又没做到”。后面是解释。"]])] }, undefined).ofKind.cycle[0]!)).toEqual({ steps: ["定目标", "熬夜", "自责“又没做到”"] });
    expect(cycleFlow(named("没有日期的线"))).toEqual({ steps: [] });
  });

  test("presents the four card sources once they have all arrived", () => {
    const demo = { sections: () => undefined, heading: () => "", title: (value: string) => value, excerpt: (_id: string, value: string) => value, englishDocument: () => undefined };
    expect(presentInsightCards({ lines: [], cycles: [], systems: [], modelCards: [], demo })).toEqual({ line: [], cycle: [], system: [], model: [] });
    expect(presentInsightCards({ lines: [], cycles: [], systems: [], demo })).toBeUndefined();
    const english = presentInsightCards({ lines: [make(ids.early, "早年的线", [["核心判断", "先做完。"]])], cycles: [], systems: [], modelCards: [], demo: { ...demo, sections: (_id, fallback) => fallback ? [{ heading: "Core judgment", body: "Finish first." }] : undefined, heading: () => "Early thread", excerpt: (_id, value) => `en:${value}` } })!;
    expect(english.line[0]).toMatchObject({ title: "Early thread", excerpt: "en:早年的线的摘要", sections: [{ heading: "Core judgment", body: "Finish first." }] });
  });

  test("turns the wikilinks the English demo carries into page links, so its clues and sources are found", () => {
    const overlay = { sections: () => undefined, heading: () => "", title: (value: string) => value, excerpt: (_id: string, value: string) => value, englishDocument: () => undefined };
    const english = presentInsightCards({
      lines: [make(ids.early, "早年的线", [["关联页面", "中文正文"]])], cycles: cards.cycle, systems: cards.system, modelCards: [], pages,
      demo: { ...overlay, sections: () => [{ heading: "Related", body: "[[被牵到的循环|the loop]] · [[An everyday system]] · [[不存在的页面]] · [[某个阶段]] · [[同名]]" }], title: (value: string) => ({ "落在这里的系统": "An everyday system" })[value] ?? value },
    })!;
    expect(english.line[0]!.sections[0]!.body).toBe(`[the loop](${href(ids.pushed)}) · [An everyday system](${href(ids.held)}) · 不存在的页面 · [某个阶段](${href("wiki/02 阶段/某个阶段")}) · 同名`);
    const thread = buildInsightModel(english, pages).ofKind.line[0]!;
    expect(thread.links).toEqual({ line: [], cycle: [ids.pushed], system: [ids.held], model: [] });
    expect(thread.sources.map((source) => source.id)).toEqual(["wiki/02 阶段/某个阶段"]);
  });

  test("keeps the shared page of an older library's models in document order and hangs every model on it under the line that links it", () => {
    const demo = { sections: () => undefined, heading: () => "", title: (value: string) => value, excerpt: (_id: string, value: string) => value, englishDocument: () => undefined };
    const overview = { ...summary(ids.overview), markdown: "", renderedMarkdown: "", properties: {}, sections: [], outgoingLinks: [], incomingLinks: [] } as WikiPage;
    // 页面上的先后和按标题排的先后相反，才看得出是不是照着页面排的。
    const legacy = presentInsightCards({ lines: [make("l", "线", [["关联页面", `[总览](${href(ids.overview)})`]])], cycles: [], systems: [], modelCards: [], demo, legacyModels: { page: overview, sections: [{ level: 2, heading: "一、认真核对", body: "证据先行。" }, { level: 2, heading: "二、大胆尝试", body: "代价要看清。" }] } })!;
    const model = buildInsightModel(legacy, undefined);
    expect(model.ofKind.model.map((item) => [item.id, item.pageId, item.verdict])).toEqual([["一、认真核对", ids.overview, "证据先行。"], ["二、大胆尝试", ids.overview, "代价要看清。"]]);
    // 一条主线链到的是这一页，页上的几个模型都算被它牵到。
    expect(model.ofKind.line[0]!.links.model).toEqual(["一、认真核对", "二、大胆尝试"]);
    expect(model.leftover).toEqual([]);
  });

  test("remembers the reading being left for the full page until the page has picked it back up", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) });
    expect(storedReading()).toBeUndefined();
    stageReading({ id: "一条判断", host: "一章" });
    expect(storedReading()).toEqual({ id: "一条判断", host: "一章" });
    expect(storedReading()).toEqual({ id: "一条判断", host: "一章" });
    clearReading();
    expect(storedReading()).toBeUndefined();
    for (const bad of ["{不是 json", "null", JSON.stringify({ id: "只有编号" })]) {
      store.set("twh:insights-reading", bad);
      expect(storedReading()).toBeUndefined();
    }
    vi.unstubAllGlobals();
    expect(() => { stageReading({ id: "一条判断", host: "一章" }); clearReading(); }).not.toThrow();
    expect(storedReading()).toBeUndefined();
  });

  test("has English for every name, question and relationship the scroll shows", () => {
    for (const kind of INSIGHT_KINDS) {
      expect(translate("en", kindName(kind)), kind).not.toBe(kindName(kind));
      expect(translate("en", kindQuestion(kind)), kind).not.toBe(kindQuestion(kind));
      for (const other of INSIGHT_KINDS) expect(translate("en", relationLabel(kind, other)), `${kind}→${other}`).not.toBe(relationLabel(kind, other));
    }
  });
});
