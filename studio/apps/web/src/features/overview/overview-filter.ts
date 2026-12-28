import type { KnowledgeOverviewView, OverviewDimension, OverviewItem } from "@the-way-here/shared";

export type OverviewDensity = "focus" | "normal" | "all";
export type OverviewDimensionFilter = "all" | OverviewDimension;

export const OVERVIEW_DENSITIES: readonly OverviewDensity[] = ["focus", "normal", "all"];
export const OVERVIEW_DIMENSIONS: readonly OverviewDimension[] = ["line", "cycle", "system", "model", "people", "ask"];

export const OVERVIEW_FLOORS: Record<OverviewDensity, number> = { focus: 62, normal: 38, all: 0 };
export const OVERVIEW_ASK_CAPS: Record<OverviewDensity, number> = { focus: 2, normal: 2, all: 6 };
export const OVERVIEW_MIN_PER_STAGE = 2;
export const OVERVIEW_BASE_RADIUS = [4.5, 10, 22, 34, 46] as const;

const KIND_ORDER: Record<OverviewItem["kind"], number> = { line: 0, cycle: 1, system: 2, model: 3, people: 4, event: 5, ask: 6 };

export type OverviewSelection = {
  visibleItems: OverviewItem[];
  visibleAsks: OverviewItem[];
  hiddenByStage: Map<string, number>;
  counts: { shown: number; total: number };
  tiers: Map<string, number>;
};

function compareItems(a: OverviewItem, b: OverviewItem): number {
  return b.weight - a.weight || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.title.localeCompare(b.title, "zh-CN") || a.id.localeCompare(b.id);
}

/** 相对分量：常规能放下的那一批做成带字的大中小圆，其余较轻的化成小点或圆点。 */
export function assignOverviewTiers(items: OverviewItem[], stageCount = 0): Map<string, number> {
  const ranked = items.filter((item) => item.kind !== "ask").sort(compareItems);
  const total = ranked.length;
  const stages = Math.max(1, stageCount || Math.ceil(total / 4));
  const labeled = Math.min(total, Math.max(8, Math.min(28, Math.round(stages * 3))));
  const sizes = [
    Math.min(4, Math.max(1, Math.round(labeled * 0.18))),
    Math.max(1, Math.round(labeled * 0.32)),
  ];
  sizes.push(Math.max(0, labeled - sizes[0]! - sizes[1]!));
  sizes.push(Math.min(total - labeled, Math.max(0, Math.round(labeled * 0.25))));
  const tiers = new Map<string, number>();
  let index = 0;
  for (let tier = 4; tier >= 1; tier -= 1) {
    const count = sizes[4 - tier] ?? 0;
    for (let at = 0; at < count && index < total; at += 1) {
      tiers.set(ranked[index]!.id, tier);
      index += 1;
    }
  }
  while (index < total) {
    tiers.set(ranked[index]!.id, 0);
    index += 1;
  }
  for (const item of items) if (item.kind === "ask" && !tiers.has(item.id)) tiers.set(item.id, 2);
  return tiers;
}

function stageQuota(count: number, total: number, target: number): number {
  if (!count) return 0;
  const share = Math.round((target * count) / Math.max(1, total));
  return Math.min(count, Math.max(Math.min(count, OVERVIEW_MIN_PER_STAGE), share));
}

function poolFor(view: KnowledgeOverviewView, dimension: OverviewDimensionFilter): { items: OverviewItem[]; asks: OverviewItem[] } {
  const items = view.items.filter((item) => item.kind !== "ask");
  const asks = view.items.filter((item) => item.kind === "ask");
  if (dimension === "all") return { items, asks };
  if (dimension === "ask") return { items: [], asks };
  return { items: items.filter((item) => item.dimension === dimension), asks: [] };
}

function selectWithin(view: KnowledgeOverviewView, pool: { items: OverviewItem[]; asks: OverviewItem[] }, density: OverviewDensity, tiers: Map<string, number>): OverviewSelection {
  const hiddenByStage = new Map<string, number>();
  if (density === "all") {
    const visibleAsks = [...pool.asks].sort(compareItems).slice(0, OVERVIEW_ASK_CAPS.all);
    return {
      visibleItems: [...pool.items].sort((a, b) => a.stageId.localeCompare(b.stageId) || compareItems(a, b)),
      visibleAsks,
      hiddenByStage,
      counts: { shown: pool.items.length + visibleAsks.length, total: pool.items.length + pool.asks.length },
      tiers,
    };
  }
  const stageCount = Math.max(1, view.stages.length);
  const target = density === "focus"
    ? Math.min(16, Math.max(8, Math.round(stageCount * 2)))
    : Math.min(24, Math.max(12, Math.round(stageCount * 3)));
  const floor = OVERVIEW_FLOORS[density];
  const byStage = new Map<string, OverviewItem[]>();
  for (const stage of view.stages) byStage.set(stage.id, []);
  for (const item of pool.items) {
    const list = byStage.get(item.stageId) || [];
    list.push(item);
  }
  const visible: OverviewItem[] = [];
  for (const stage of view.stages) {
    const items = (byStage.get(stage.id) || []).sort(compareItems);
    if (!items.length) continue;
    const quota = stageQuota(items.length, pool.items.length, target);
    const mandatory = Math.min(items.length, OVERVIEW_MIN_PER_STAGE, quota);
    const picked = items.slice(0, mandatory);
    for (let at = mandatory; at < quota; at += 1) {
      const item = items[at];
      if (!item || item.weight < floor) break;
      picked.push(item);
    }
    visible.push(...picked);
    hiddenByStage.set(stage.id, items.length - picked.length);
  }
  const visibleAsks = [...pool.asks].sort(compareItems).slice(0, OVERVIEW_ASK_CAPS[density]);
  for (const ask of visibleAsks) {
    if (!ask.stageId) continue;
    hiddenByStage.set(ask.stageId, hiddenByStage.get(ask.stageId) || 0);
  }
  return {
    visibleItems: visible,
    visibleAsks,
    hiddenByStage,
    counts: { shown: visible.length + visibleAsks.length, total: pool.items.length + pool.asks.length },
    tiers,
  };
}

export function selectOverview(view: KnowledgeOverviewView, density: OverviewDensity, dimension: OverviewDimensionFilter = "all"): OverviewSelection {
  const tiers = assignOverviewTiers(view.items, view.stages.length);
  const selection = selectWithin(view, poolFor(view, dimension), density, tiers);
  if (density !== "all") {
    for (const item of selection.visibleItems) if ((tiers.get(item.id) ?? 0) < 2) tiers.set(item.id, 2);
  }
  return selection;
}

/** 「怎么选的？」里三档各有多少条，按全部类别计算。 */
export function overviewDensityCounts(view: KnowledgeOverviewView): Record<OverviewDensity, number> {
  const tiers = assignOverviewTiers(view.items, view.stages.length);
  const pool = poolFor(view, "all");
  const result = {} as Record<OverviewDensity, number>;
  for (const density of OVERVIEW_DENSITIES) result[density] = selectWithin(view, pool, density, tiers).counts.shown;
  return result;
}

/** 某个阶段在指定密度下还能看到多少条，给路牌上的“还有 N 条”用。 */
export function overviewStageTotals(view: KnowledgeOverviewView, dimension: OverviewDimensionFilter = "all"): Map<string, number> {
  const pool = poolFor(view, dimension);
  const totals = new Map<string, number>();
  for (const item of pool.items) totals.set(item.stageId, (totals.get(item.stageId) || 0) + 1);
  return totals;
}
