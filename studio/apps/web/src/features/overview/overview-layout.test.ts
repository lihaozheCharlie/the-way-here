import { describe, expect, it } from "vitest";
import type { KnowledgeOverviewView, OverviewItem, OverviewStage } from "@the-way-here/shared";
import { assignOverviewTiers, selectOverview } from "./overview-filter";
import { layoutOverview } from "./overview-layout";

function makeView(stageCount: number, perStage: number): KnowledgeOverviewView {
  const stages: OverviewStage[] = Array.from({ length: stageCount }, (_, index) => ({
    id: `s${index + 1}`, pageId: `s${index + 1}`, title: `阶段${index + 1}`, short: `阶段${index + 1}`, range: `20${10 + index}-2020`, summary: "", current: index === stageCount - 1, lane: 0, order: index,
  }));
  const items: OverviewItem[] = [];
  for (let stage = 0; stage < stageCount; stage += 1) {
    for (let at = 0; at < perStage; at += 1) {
      const id = `i-${stage}-${at}`;
      items.push({
        id, pageId: id, title: `理解 ${id}`, short: `理解${at}`, summary: "", kind: "line", dimension: "line",
        stageId: stages[stage]!.id, stageIds: stages.slice(0, stage + 1).map((entry) => entry.id),
        weight: 95 - at * 8 - stage * 2, weightParts: { base: 30, evidence: 0, recent: 0, span: 0, links: 0, importance: 0 },
        evidenceCount: 0, evidence: [], relatedIds: [],
      });
    }
  }
  return { stages, items, meta: { pageCount: items.length, sourceCount: 2 } };
}

function overlaps(bubbles: Array<{ x: number; y: number; radius: number }>): number {
  let count = 0;
  for (let i = 0; i < bubbles.length; i += 1) for (let j = i + 1; j < bubbles.length; j += 1) {
    if (Math.hypot(bubbles[i]!.x - bubbles[j]!.x, bubbles[i]!.y - bubbles[j]!.y) < bubbles[i]!.radius + bubbles[j]!.radius - 0.6) count += 1;
  }
  return count;
}

describe("overview layout", () => {
  it("lays out every bubble without overlap, inside the canvas, and connects stage pins", () => {
    const view = makeView(8, 6);
    const selection = selectOverview(view, "normal");
    const layout = layoutOverview({ stages: view.stages, items: selection.visibleItems, asks: selection.visibleAsks, tiers: selection.tiers });
    expect(layout.bubbles).toHaveLength(selection.visibleItems.length);
    expect(overlaps(layout.bubbles)).toBe(0);
    for (const bubble of layout.bubbles) {
      expect(bubble.x - bubble.radius).toBeGreaterThanOrEqual(7);
      expect(bubble.x + bubble.radius).toBeLessThanOrEqual(layout.width - 7);
      expect(bubble.y - bubble.radius).toBeGreaterThanOrEqual(7);
      expect(bubble.y + bubble.radius).toBeLessThanOrEqual(layout.height - 7);
    }
    expect(layout.stages).toHaveLength(8);
    for (let i = 0; i < layout.stages.length; i += 1) for (let j = i + 1; j < layout.stages.length; j += 1) {
      const a = layout.stages[i]!;
      const b = layout.stages[j]!;
      const overlapX = Math.abs(a.x - b.x) < (a.width + b.width) / 2;
      const overlapY = Math.abs(a.y - b.y) < (a.height + b.height) / 2;
      expect(overlapX && overlapY).toBe(false);
    }
    expect(layout.ticks).toHaveLength(8);
    expect(Object.keys(layout.spans).length).toBeGreaterThan(0);
  });

  it("places all pieces in all mode, keeping tiny dots tidy, and is deterministic", () => {
    const view = makeView(6, 8);
    const selection = selectOverview(view, "all");
    const first = layoutOverview({ stages: view.stages, items: selection.visibleItems, asks: selection.visibleAsks, tiers: selection.tiers });
    const second = layoutOverview({ stages: view.stages, items: selection.visibleItems, asks: selection.visibleAsks, tiers: selection.tiers });
    expect(first).toEqual(second);
    expect(first.bubbles).toHaveLength(48);
    expect(overlaps(first.bubbles)).toBe(0);
    expect(first.bubbles.some((bubble) => bubble.tier === 0 && bubble.radius <= 4.5)).toBe(true);
  });

  it("handles an empty road and a single stage", () => {
    const empty = layoutOverview({ stages: [{ id: "s", short: "一路", range: "" }], items: [], asks: [], tiers: new Map() });
    expect(empty.bubbles).toEqual([]);
    expect(empty.stages).toHaveLength(1);
    const tiers = assignOverviewTiers([], 1);
    expect(tiers.size).toBe(0);
    const singleView = makeView(1, 2);
    const selection = selectOverview(singleView, "normal");
    const layout = layoutOverview({ stages: singleView.stages, items: selection.visibleItems, asks: selection.visibleAsks, tiers: selection.tiers });
    expect(layout.bubbles).toHaveLength(2);
    expect(overlaps(layout.bubbles)).toBe(0);
  });

  it("spreads open questions in two columns when there are many and keeps them in bounds", () => {
    const view = makeView(3, 2);
    const asks: OverviewItem[] = Array.from({ length: 6 }, (_, index) => ({
      ...view.items[0]!, id: `ask-${index}`, kind: "ask", dimension: "ask", title: `问题${index}`, short: `问题${index}`,
    }));
    const selection = selectOverview({ ...view, items: [...view.items, ...asks] }, "all");
    const layout = layoutOverview({ stages: view.stages, items: selection.visibleItems, asks: selection.visibleAsks, tiers: selection.tiers });
    expect(layout.asks).toHaveLength(6);
    expect(new Set(layout.asks.map((ask) => ask.x)).size).toBe(2);
    for (const ask of layout.asks) {
      expect(ask.x + ask.radius).toBeLessThanOrEqual(layout.width);
      expect(ask.y + ask.radius).toBeLessThanOrEqual(layout.height);
    }
  });
});
