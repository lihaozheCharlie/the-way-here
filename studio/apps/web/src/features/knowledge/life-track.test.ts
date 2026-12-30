import { describe, expect, it } from "vitest";
import type { LifeStageView, WikiPageSummary } from "@the-way-here/shared";
import {
  TRACK_LANE_H,
  TRACK_NODE_GAP,
  TRACK_NODE_MAX_W,
  TRACK_NODE_MIN_W,
  cleanEventExcerpt,
  clampPointerLeft,
  defaultStageId,
  layoutLifeTrack,
  nowStageId,
  orderStageEvents,
  orderedStageSpans,
  parseStageRange,
  pickStageId,
  resolveStageSpans,
  stageHeadTitle,
  stageShortLabel,
  stepStageIndex,
} from "./life-track";

const page = (id: string, title = id): WikiPageSummary => ({
  id, title, relativePath: `wiki/${id}.md`, excerpt: `关于${id}的摘要`, category: "life-stages",
  aliases: [], tags: [], locations: [], sources: [], modifiedAt: "2026-12-30", isSource: false,
  // 模拟真实库里「end」只是页面最后修改时间：解析时间范围绝不能误用它。
  start: "2026-05-12", end: "2026-12-05",
});

const stage = (id: string, range: string, order: number, lane = 0, current = false, title = id): LifeStageView => ({
  page: page(id, title), range, focus: `${id} 的核心问题`, lane, order, current,
  relatedEvents: [], relatedPeople: [], relatedPlaces: [], relatedSystems: [], relatedLetters: [],
});

// 覆盖多段无年份开头、近年几段密集相邻、外加一条并行支线的结构。
const crowdedStages = () => [
  stage("chu", "初中时期", 0, 0, false, "甲阶段：幼年记事"),
  stage("gao", "高中时期", 1, 0, false, "乙阶段：少年求学"),
  stage("uni", "2013-2017", 2, 0, false, "丙阶段：大学时光"),
  stage("hw", "2017-2022", 3, 0, false, "丁阶段：初入职场"),
  stage("bd", "2022.2—2026.11", 4, 0, false, "戊阶段：平台成长"),
  stage("jh", "2026 年初—2026.11", 5, 0, false, "己阶段：新方向"),
  stage("ov", "2026.11.30 至今", 6, 0, true, "庚阶段：独立探索"),
  stage("fam", "2024 至今", 7, 1, true, "并行支线：家庭时光"),
];

describe("parseStageRange", () => {
  it("parses bare years, month decimals, Chinese month words and seasons without swallowing adjacent years", () => {
    const now = 2026.99;
    expect(parseStageRange("2013-2017", now)).toEqual({ start: 2013, end: 2017 });
    expect(parseStageRange("2022.2—2026.11", now)?.start).toBeCloseTo(2022 + 1 / 12, 5);
    expect(parseStageRange("2022.2—2026.11", now)?.end).toBeCloseTo(2026 + 11 / 12, 5);
    expect(parseStageRange("2026 年初—2026.11", now)?.start).toBeCloseTo(2026.08, 5);
    expect(parseStageRange("2007-09-01 — 2010-06-30", now)).toEqual({ start: 2007 + 8 / 12, end: 2010 + 6 / 12 });
    expect(parseStageRange("2013年9月—2017年6月", now)).toEqual({ start: 2013 + 8 / 12, end: 2017 + 6 / 12 });
  });

  it("uses nowYear for current stages and ignores edit-date frontmatter on undated ranges", () => {
    expect(parseStageRange("2026.11.30 至今", 2026.99)).toEqual({ start: 2026 + 10 / 12, end: 2026.99 });
    expect(parseStageRange("2024 至今", 2026.99)).toEqual({ start: 2024, end: 2026.99 });
    expect(parseStageRange("初中时期", 2026.99)).toBeUndefined();
    expect(parseStageRange("待补充", 2026.99)).toBeUndefined();
  });
});

describe("stage span resolution and ordering", () => {
  it("places undated leading stages in chronological slots before the first dated stage", () => {
    const spans = resolveStageSpans(crowdedStages(), 2026.99);
    const byId = Object.fromEntries(spans.map((s) => [s.stage.page.id, s]));
    expect(byId.chu!.start).toBeCloseTo(2006, 5);
    expect(byId.chu!.end).toBeCloseTo(2009.5, 5);
    expect(byId.gao!.start).toBeCloseTo(2009.5, 5);
    expect(byId.gao!.end).toBeCloseTo(2013, 5);
    expect(byId.chu!.estimated).toBe(true);
    expect(byId.uni!.estimated).toBe(false);

    const ordered = orderedStageSpans(crowdedStages(), 2026.99);
    expect(ordered.map((s) => s.stage.page.id)).toEqual(["chu", "gao", "uni", "hw", "bd", "fam", "jh", "ov"]);
  });

  it("interpolates middle undated stages between neighbors and handles all-undated libraries", () => {
    const middle = resolveStageSpans([
      stage("a", "2000-2010", 0), stage("u", "间隔时期", 1), stage("b", "2020-2024", 2),
    ], 2026.5);
    expect(middle[1]).toMatchObject({ start: 2010, end: 2020, estimated: true });

    const all = resolveStageSpans([stage("x", "童年", 0), stage("y", "少年", 1), stage("z", "青年", 2)], 2026.5);
    expect(all.map((s) => s.start)).toEqual([2026.5 - 10.5, 2026.5 - 7, 2026.5 - 3.5]);
    expect(all.map((s) => s.end)).toEqual([2026.5 - 7, 2026.5 - 3.5, 2026.5]);
  });

  it("picks current main stage by default, honors ?stage= and steps within bounds", () => {
    const stages = crowdedStages();
    const ordered = orderedStageSpans(stages, 2026.99);
    expect(defaultStageId(ordered)).toBe("ov");
    expect(pickStageId(stages, ordered, "fam")).toBe("fam");
    expect(pickStageId(stages, ordered, "missing")).toBe("ov");

    const demoStages = stages.map((s) => ({ ...s, current: false, lane: 0 }));
    expect(defaultStageId(orderedStageSpans(demoStages, 2026.99))).toBe("ov");

    expect(stepStageIndex(0, 5, -1)).toBeUndefined();
    expect(stepStageIndex(4, 5, 1)).toBeUndefined();
    expect(stepStageIndex(2, 5, -1)).toBe(1);
    expect(stepStageIndex(2, 5, 1)).toBe(3);
  });
});

describe("stage labels", () => {
  it("extracts node and compact labels from Chinese and English titles without eating leading numbers", () => {
    expect(stageHeadTitle("中学阶段：少年记事")).toBe("中学阶段");
    expect(stageShortLabel("中学阶段：少年记事")).toBe("中学");
    expect(stageHeadTitle("开源小组阶段：兴趣与记录")).toBe("开源小组阶段");
    expect(stageShortLabel("开源小组阶段：兴趣与记录")).toBe("开源小组");
    expect(stageHeadTitle("第一份工作 · 互联网公司")).toBe("第一份工作");
    expect(stageHeadTitle("00 初中住校与重新投入学习")).toBe("初中住校与重新投入学习");
    expect(stageHeadTitle("3个关键选择")).toBe("3个关键选择");
    expect(stageHeadTitle("Middle school: from avoiding to choosing again")).toBe("Middle school");
    expect(stageHeadTitle("阶段")).toBe("阶段");
    expect(stageShortLabel("阶段")).toBe("阶段");
  });
});

describe("layoutLifeTrack", () => {
  it("keeps lanes separate and never overlaps nodes on the same lane, even when dates cluster", () => {
    const ordered = orderedStageSpans(crowdedStages(), 2026.99);
    const layout = layoutLifeTrack(ordered, 2026.99);
    expect(layout.rows.map((row) => row.labelKey)).toEqual(["人生主线", "并行人生线"]);
    expect(layout.height).toBeGreaterThan(TRACK_LANE_H * 2);
    expect(layout.nodes).toHaveLength(8);

    for (const row of layout.rows) {
      const rowNodes = layout.nodes.filter((node) => node.row === row.row).sort((a, b) => a.left - b.left);
      for (let i = 1; i < rowNodes.length; i++) {
        expect(rowNodes[i]!.left).toBeGreaterThanOrEqual(rowNodes[i - 1]!.left + rowNodes[i - 1]!.width + TRACK_NODE_GAP - 1e-6);
      }
    }
    for (const node of layout.nodes) {
      expect(node.width).toBeGreaterThanOrEqual(TRACK_NODE_MIN_W);
      expect(node.width).toBeLessThanOrEqual(TRACK_NODE_MAX_W);
      expect(node.left + node.width).toBeLessThanOrEqual(layout.width);
      expect(node.parallel).toBe(node.row === 1);
    }
    expect(layout.nodeById.ov!.left).toBeGreaterThan(layout.nodeById.jh!.left);
    expect(layout.nowX).toBeGreaterThan(0);
    expect(layout.nowX).toBeLessThan(layout.width);
    expect(layout.ticks.every((tick) => !tick.major || tick.year % 5 === 0)).toBe(true);
  });

  it("collapses to a single main lane when no parallel stages exist and clamps the pointer into view", () => {
    const mainOnly = crowdedStages().filter((s) => s.lane === 0);
    const layout = layoutLifeTrack(orderedStageSpans(mainOnly, 2026.99), 2026.99);
    expect(layout.rows).toHaveLength(1);
    expect(layout.nodes.every((node) => node.row === 0 && !node.parallel)).toBe(true);
    expect(clampPointerLeft(10, 0, 1000)).toBe(28);
    expect(clampPointerLeft(990, 0, 1000)).toBe(972);
    expect(clampPointerLeft(420, 0, 1000)).toBe(420);
    expect(clampPointerLeft(420, 300, 500)).toBe(420);
  });
});

describe("now target and event list ordering", () => {
  it("picks the latest-starting current main stage when several main rows say 至今", () => {
    const bothCurrent = crowdedStages().map((s) => (s.page.id === "bd" || s.page.id === "ov" ? { ...s, current: true } : s));
    const ordered = orderedStageSpans(bothCurrent, 2026.99);
    expect(nowStageId(ordered)).toBe("ov");
    expect(defaultStageId(ordered)).toBe("ov");
  });

  it("orders events chronologically with undated last and strips boilerplate prefix in preview only", () => {
    const ev = (id: string, start?: string) => ({ ...page(id, id), start } as WikiPageSummary);
    const ordered = orderStageEvents([ev("c", "2023-06-19"), ev("u"), ev("a", "2017-09-26"), ev("b", "2022-02-08")]);
    expect(ordered.map((e) => e.id)).toEqual(["a", "b", "c", "u"]);
    expect(cleanEventExcerpt("1. 一句话定义 换到新城市后，开始新的工作。")).toBe("换到新城市后，开始新的工作。");
    expect(cleanEventExcerpt("一句话定义：核心问题在这里")).toBe("核心问题在这里");
    expect(cleanEventExcerpt("普通摘要保持原样")).toBe("普通摘要保持原样");
  });
});
