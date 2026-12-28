import { describe, expect, it } from "vitest";
import type { KnowledgeOverviewView, OverviewItem, OverviewStage } from "@the-way-here/shared";
import { assignOverviewTiers, overviewDensityCounts, selectOverview } from "./overview-filter";

function stage(id: string, order: number): OverviewStage {
  return { id, pageId: id, title: id, short: id, range: "", summary: "", current: order === 2, lane: 0, order };
}

function item(id: string, stageId: string, weight: number, extra: Partial<OverviewItem> = {}): OverviewItem {
  return {
    id, pageId: id, title: id, short: id, summary: "", kind: "line", dimension: "line", stageId, stageIds: [stageId],
    weight, weightParts: { base: 30, evidence: 0, recent: 0, span: 0, links: 0, importance: 0 }, evidenceCount: 0, evidence: [], relatedIds: [],
    ...extra,
  };
}

const stages = [stage("s1", 0), stage("s2", 1), stage("s3", 2)];
const items: OverviewItem[] = [
  item("a1", "s1", 95), item("a2", "s1", 80), item("a3", "s1", 70), item("a4", "s1", 40, { kind: "event", dimension: "line" }), item("a5", "s1", 20, { kind: "event" }),
  item("b1", "s2", 90, { kind: "cycle", dimension: "cycle" }), item("b2", "s2", 75, { kind: "cycle", dimension: "cycle" }), item("b3", "s2", 30, { kind: "cycle", dimension: "cycle" }),
  item("c1", "s2", 50, { kind: "model", dimension: "model" }), item("c2", "s2", 35, { kind: "model", dimension: "model" }),
  item("d1", "s3", 60, { kind: "system", dimension: "system" }), item("d2", "s3", 10, { kind: "people", dimension: "people" }),
];
const ask = item("ask1", "s3", 70, { kind: "ask", dimension: "ask", title: "接下来往哪走" });
const view: KnowledgeOverviewView = { stages, items: [...items, ask], meta: { pageCount: 12, sourceCount: 4 } };

describe("overview selection", () => {
  it("puts every stage at least two pieces on the road in normal and featured modes", () => {
    const normal = selectOverview(view, "normal");
    const focus = selectOverview(view, "focus");
    for (const stageItem of stages) {
      expect(normal.visibleItems.filter((entry) => entry.stageId === stageItem.id).length).toBeGreaterThanOrEqual(2);
      expect(focus.visibleItems.filter((entry) => entry.stageId === stageItem.id).length).toBeGreaterThanOrEqual(2);
    }
    expect(normal.counts.shown).toBeGreaterThanOrEqual(focus.counts.shown);
    expect(normal.counts.total).toBe(13);
    expect(normal.visibleAsks).toHaveLength(1);
  });

  it("hides low-weight extras in normal and focus, and keeps them all in all mode", () => {
    const normal = selectOverview(view, "normal");
    expect(normal.visibleItems.map((entry) => entry.id)).toContain("a3");
    expect(normal.visibleItems.map((entry) => entry.id)).not.toContain("a5");
    const all = selectOverview(view, "all");
    expect(all.visibleItems).toHaveLength(items.length);
    expect(all.counts).toEqual({ shown: 13, total: 13 });
    expect(overviewDensityCounts(view)).toMatchObject({ normal: normal.counts.shown, all: 13 });
  });

  it("filters by dimension and recalculates the selection without empty roads", () => {
    const cycle = selectOverview(view, "normal", "cycle");
    expect(cycle.visibleItems.every((entry) => entry.dimension === "cycle")).toBe(true);
    expect(cycle.counts).toEqual({ shown: 2, total: 3 });
    const model = selectOverview(view, "focus", "model");
    expect(model.visibleItems.map((entry) => entry.id)).toEqual(["c1", "c2"]);
    expect(model.counts).toEqual({ shown: 2, total: 2 });
    const askOnly = selectOverview(view, "normal", "ask");
    expect(askOnly.visibleItems).toEqual([]);
    expect(askOnly.visibleAsks.map((entry) => entry.id)).toEqual(["ask1"]);
    expect(askOnly.counts).toEqual({ shown: 1, total: 1 });
  });

  it("gives visible pieces in a filtered or dense mode a readable minimum size tier", () => {
    const focus = selectOverview(view, "focus");
    for (const visible of focus.visibleItems) expect(focus.tiers.get(visible.id)).toBeGreaterThanOrEqual(2);
    const all = selectOverview(view, "all");
    const tiers = assignOverviewTiers(view.items, stages.length);
    expect(Math.max(...[...tiers.values()])).toBeLessThanOrEqual(4);
    expect([...all.tiers.values()].filter((tier) => tier === 0).length).toBeGreaterThan(0);
  });
});
