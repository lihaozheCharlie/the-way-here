import type { LifeStageView } from "@the-way-here/shared";

export const TRACK_PX_PER_YEAR = 64;
export const TRACK_PAD_X = 16;
export const TRACK_AXIS_H = 28;
export const TRACK_LANE_H = 52;
export const TRACK_ROW_GAP = 8;
export const TRACK_NODE_MIN_W = 124;
export const TRACK_NODE_MAX_W = 216;
export const TRACK_NODE_GAP = 10;
const DEFAULT_UNDATED_SPAN = 3.5;
const MIN_STAGE_YEARS = 0.2;

export type StageSpan = {
  stage: LifeStageView;
  start: number;
  end: number;
  estimated: boolean;
};

export type TrackNodeLayout = {
  id: string;
  row: number;
  parallel: boolean;
  left: number;
  top: number;
  width: number;
};

export type TrackTick = { year: number; x: number; major: boolean };

export type TrackRowMeta = { row: number; parallel: boolean; labelKey: "人生主线" | "并行人生线" };

export type TrackLayout = {
  originYear: number;
  nowYear: number;
  nowX: number;
  width: number;
  height: number;
  rows: TrackRowMeta[];
  ticks: TrackTick[];
  gridYears: Array<{ year: number; x: number }>;
  nodes: TrackNodeLayout[];
  nodeById: Record<string, TrackNodeLayout>;
};

export function nowDecimalYear(date: Date = new Date()): number {
  const year = date.getFullYear();
  const dayStart = Date.UTC(year, date.getMonth(), date.getDate());
  const yearStart = Date.UTC(year, 0, 1);
  const nextYearStart = Date.UTC(year + 1, 0, 1);
  return year + (dayStart - yearStart) / (nextYearStart - yearStart);
}

function monthAfter(range: string, endIndex: number): number | undefined {
  const rest = range.slice(endIndex, endIndex + 12);
  const dot = rest.match(/^[-./](\d{1,2})(?!\d)/);
  const zh = rest.match(/^\s*年\s*(\d{1,2})\s*月(?!\d)/);
  const raw = dot?.[1] || zh?.[1];
  if (!raw) return undefined;
  const month = Number(raw);
  return month >= 1 && month <= 12 ? month : undefined;
}

function seasonOffsetAfter(range: string, endIndex: number, kind: "start" | "end"): number | undefined {
  const rest = range.slice(endIndex, endIndex + 6).replace(/^\s*年\s*/, "");
  const hint = rest.match(/^(年初|年底|年末|年中|初|底|末|中)/)?.[1];
  if (!hint) return undefined;
  if (kind === "start") return hint === "初" || hint === "年初" ? 0.08 : hint === "中" || hint === "年中" ? 0.5 : 0.92;
  return hint === "初" || hint === "年初" ? 0.2 : hint === "中" || hint === "年中" ? 0.55 : 1;
}

function tokenPoint(range: string, token: RegExpMatchArray, kind: "start" | "end"): number {
  const year = Number(token[0]);
  const endIndex = (token.index ?? 0) + token[0].length;
  const month = monthAfter(range, endIndex);
  if (month !== undefined) return kind === "start" ? year + (month - 1) / 12 : year + month / 12;
  const season = seasonOffsetAfter(range, endIndex, kind);
  if (season !== undefined) return year + season;
  return year;
}

/** 只用阶段「时间范围」里的年份；页面 frontmatter 的 end 常是最后构建时间，不能当阶段结束。 */
export function parseStageRange(range: string, nowYear: number): { start: number; end: number } | undefined {
  const tokens = [...range.matchAll(/(?:19|20)\d{2}/g)];
  if (!tokens.length) return undefined;
  const current = /至今|现在|current/i.test(range);
  const start = tokenPoint(range, tokens[0]!, "start");
  const end = current ? Math.max(nowYear, start) : Math.max(tokenPoint(range, tokens.at(-1)!, "end"), start + MIN_STAGE_YEARS);
  return { start, end };
}

export function resolveStageSpans(stages: LifeStageView[], nowYear: number = nowDecimalYear()): StageSpan[] {
  const indexed = stages.map((stage, index) => ({ stage, index, interval: parseStageRange(stage.range, nowYear) }));
  const dated = indexed.filter((item) => item.interval);
  const undated = indexed.filter((item) => !item.interval).sort((a, b) => a.stage.order - b.stage.order || a.index - b.index);
  const resolved = new Map<string, StageSpan>();

  for (const item of indexed) {
    if (item.interval) resolved.set(item.stage.page.id, { stage: item.stage, start: item.interval.start, end: item.interval.end, estimated: false });
  }

  const brackets = new Map<string, typeof undated>();
  for (const item of undated) {
    const prev = dated.filter((d) => d.stage.order < item.stage.order).sort((a, b) => b.stage.order - a.stage.order)[0];
    const next = dated.filter((d) => d.stage.order > item.stage.order).sort((a, b) => a.stage.order - b.stage.order)[0];
    const key = `${prev?.stage.page.id ?? ""}->${next?.stage.page.id ?? ""}`;
    const group = brackets.get(key) || [];
    group.push(item);
    brackets.set(key, group);
  }

  for (const group of brackets.values()) {
    const first = group[0]!;
    const prev = dated.filter((d) => d.stage.order < first.stage.order).sort((a, b) => b.stage.order - a.stage.order)[0];
    const next = dated.filter((d) => d.stage.order > first.stage.order).sort((a, b) => a.stage.order - b.stage.order)[0];
    const k = group.length;
    let left = 0;
    let span = DEFAULT_UNDATED_SPAN * k;
    if (prev && next) {
      const lo = prev.interval!.end;
      const hi = next.interval!.start;
      if (hi - lo >= k * 0.5) { left = lo; span = hi - lo; } else { left = hi - span; }
    } else if (next) left = next.interval!.start - span;
    else if (prev) left = prev.interval!.end;
    else left = nowYear - span;
    const slot = span / k;
    group.forEach((item, i) => {
      const start = left + i * slot;
      resolved.set(item.stage.page.id, { stage: item.stage, start, end: start + Math.max(slot, MIN_STAGE_YEARS), estimated: true });
    });
  }

  return stages.map((stage) => resolved.get(stage.page.id)!);
}

/** 从左到右的时间顺序：上一段/下一段、迷你条胶囊共用这一套顺序，主线与并行线排在一起。 */
export function orderedStageSpans(stages: LifeStageView[], nowYear: number = nowDecimalYear()): StageSpan[] {
  return [...resolveStageSpans(stages, nowYear)].sort((a, b) =>
    a.start - b.start
    || Number(a.stage.lane > 0) - Number(b.stage.lane > 0)
    || a.stage.lane - b.stage.lane
    || a.stage.order - b.stage.order);
}

/** 「回到现在」与默认选中：优先落在当前主线里开始最晚的一段（最靠近 NOW 线），其次任意当前段，再退到最靠后的主线。 */
export function nowStageId(ordered: StageSpan[]): string | undefined {
  const currentMain = [...ordered].reverse().find((span) => span.stage.current && span.stage.lane === 0);
  if (currentMain) return currentMain.stage.page.id;
  const currentAny = [...ordered].reverse().find((span) => span.stage.current);
  if (currentAny) return currentAny.stage.page.id;
  const last = [...ordered].reverse().find((span) => span.stage.lane === 0) || ordered.at(-1);
  return last?.stage.page.id;
}

export function defaultStageId(ordered: StageSpan[]): string | undefined {
  return nowStageId(ordered);
}

/** 阶段详情里的事件按发生日期从左往右（早到晚）排；没日期的排在后面并保持原相对顺序。 */
export function orderStageEvents(events: LifeStageView["relatedEvents"]): LifeStageView["relatedEvents"] {
  return events
    .map((event, index) => ({ event, index }))
    .sort((a, b) => (a.event.start || "9999-12-31").localeCompare(b.event.start || "9999-12-31") || a.index - b.index)
    .map((item) => item.event);
}

/** 关键事件列表摘要常带「1. 一句话定义」模板头，列表预览剥掉它，弹窗原文不受影响。 */
export function cleanEventExcerpt(excerpt: string): string {
  return excerpt.replace(/^\s*(?:\d+\s*[.、]\s*)?一句话定义[：:\s]\s*/, "").trim();
}

export function pickStageId(stages: LifeStageView[], ordered: StageSpan[], requestedId?: string | null): string | undefined {
  if (requestedId && stages.some((stage) => stage.page.id === requestedId)) return requestedId;
  return defaultStageId(ordered);
}

export function stepStageIndex(index: number, total: number, delta: number): number | undefined {
  if (index < 0 || index >= total) return undefined;
  const next = index + delta;
  return next >= 0 && next < total ? next : undefined;
}

/** 节点上的短标题：取冒号或「 · 」前的名字，完整标题留在详情卡与悬停提示。 */
export function stageHeadTitle(title: string): string {
  const clean = title.replace(/^\d{1,3}[、.\s]+/, "").trim();
  const colonPart = clean.split(/[：:]/)[0]?.trim() || clean;
  const dotPart = colonPart.split(/\s*·\s*/)[0]?.trim();
  return dotPart || colonPart || clean;
}

/** 迷你胶囊与底部引导语的更短叫法：去掉末尾「阶段」二字（「初中阶段」→「初中」）。 */
export function stageShortLabel(title: string): string {
  const head = stageHeadTitle(title);
  const stripped = head.replace(/\s*阶段$/, "").trim();
  return stripped || head;
}

export function layoutLifeTrack(ordered: StageSpan[], nowYear: number = nowDecimalYear()): TrackLayout {
  const hasParallel = ordered.some((span) => span.stage.lane > 0);
  const rows: TrackRowMeta[] = [
    { row: 0, parallel: false, labelKey: "人生主线" },
    ...(hasParallel ? [{ row: 1, parallel: true, labelKey: "并行人生线" as const }] : []),
  ];
  const minStart = Math.min(nowYear, ...ordered.map((span) => span.start));
  const originYear = Number.isFinite(minStart) ? Math.floor(minStart) - 1 : new Date().getFullYear() - 10;
  const x = (year: number) => TRACK_PAD_X + (year - originYear) * TRACK_PX_PER_YEAR;

  const nodes: TrackNodeLayout[] = [];
  const nodeById: Record<string, TrackNodeLayout> = {};
  for (const meta of rows) {
    let prevRight: number | undefined;
    const rowItems = ordered.filter((span) => meta.parallel ? span.stage.lane > 0 : span.stage.lane === 0);
    for (const span of rowItems) {
      const width = Math.min(TRACK_NODE_MAX_W, Math.max(TRACK_NODE_MIN_W, (span.end - span.start) * TRACK_PX_PER_YEAR));
      const idealLeft = Math.max(TRACK_PAD_X, x(span.start));
      const left = prevRight === undefined ? idealLeft : Math.max(idealLeft, prevRight + TRACK_NODE_GAP);
      const node: TrackNodeLayout = {
        id: span.stage.page.id,
        row: meta.row,
        parallel: meta.parallel,
        left,
        top: TRACK_AXIS_H + meta.row * (TRACK_LANE_H + TRACK_ROW_GAP),
        width,
      };
      nodes.push(node);
      nodeById[node.id] = node;
      prevRight = left + width;
    }
  }

  const maxNodeRight = Math.max(TRACK_PAD_X, ...nodes.map((node) => node.left + node.width));
  const nowX = x(nowYear);
  const endTickYear = Math.max(originYear, Math.ceil(nowYear), originYear + Math.ceil((maxNodeRight - TRACK_PAD_X) / TRACK_PX_PER_YEAR));
  const ticks: TrackTick[] = [];
  for (let year = originYear; year <= endTickYear; year++) ticks.push({ year, x: x(year), major: year % 5 === 0 });

  return {
    originYear,
    nowYear,
    nowX,
    width: Math.max(x(endTickYear), maxNodeRight) + TRACK_PAD_X,
    height: TRACK_AXIS_H + rows.length * (TRACK_LANE_H + TRACK_ROW_GAP),
    rows,
    ticks,
    gridYears: ticks.filter((tick) => tick.major).map((tick) => ({ year: tick.year, x: tick.x })),
    nodes,
    nodeById,
  };
}

export function clampPointerLeft(nodeCenterInTrack: number, scrollerLeftInTrack: number, scrollerWidth: number): number {
  return Math.min(Math.max(nodeCenterInTrack, scrollerLeftInTrack + 28), scrollerLeftInTrack + Math.max(56, scrollerWidth) - 28);
}
