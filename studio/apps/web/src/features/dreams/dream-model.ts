import type { DreamDateRange, DreamRun, DreamPointCandidate, DreamPointInput, DreamReport } from "@the-way-here/shared";
import { tr } from "../../shared/i18n";
export { dreamTitle } from "@the-way-here/shared";

export const dreamActive = (run: DreamRun) => run.status === "queued" || run.status === "running";
export const dreamFinished = (run: DreamRun) => ["ready", "partial", "insufficient"].includes(run.status);
export const dreamStatuses: Record<DreamRun["status"], string> = { queued: "等待入梦", running: "做梦中", ready: "已醒来", partial: "部分完成", insufficient: "依据较少", failed: "核对未完成", cancelled: "已停止" };
export const pointKey = (source: DreamPointCandidate["source"]) => source.kind + ":" + ("pageId" in source ? source.pageId : source.pointId);

export function dreamParagraphs(text: string): string[] {
  return text.trim().split(/\n+/).filter(Boolean).flatMap(paragraph => {
    const parts: string[] = [];
    let current = "";
    for (const sentence of paragraph.split(/(?<=[。！？])/u)) {
      if (current && current.length + sentence.length > 140) {
        parts.push(current.trim());
        current = "";
      }
      current += sentence;
    }
    if (current.trim()) parts.push(current.trim());
    return parts;
  });
}

/** Interpolate undated nodes, then spread close dates within their lane in timeline order. */
export function spaceDreamNodes(desired: Array<number | undefined>, left: number, right: number, gap: number) {
  if (!desired.length) return [];
  const anchors = [{ index: -1, x: left }, ...desired.flatMap((x, index) => x === undefined ? [] : [{ index, x }]),
    { index: desired.length, x: right }];
  const distance = Math.min(gap, (right - left) / Math.max(1, desired.length - 1));
  const positions: number[] = [];
  let next = 1;
  for (let i = 0; i < desired.length; i++) {
    const before = anchors[next - 1]!;
    const after = anchors[next]!;
    const ideal = desired[i] ?? before.x + (after.x - before.x) * ((i - before.index) / (after.index - before.index));
    const lower = i === 0 ? left : positions[i - 1]! + distance;
    const upper = right - (desired.length - 1 - i) * distance;
    positions.push(Math.min(upper, Math.max(lower, ideal)));
    if (after.index === i) next++;
  }
  return positions;
}

function singleDateRange(value: string): DreamDateRange | undefined {
  const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(value.trim());
  if (!match) return;
  const [, year, month, day] = match;
  if (!month) return { earliest: year + "-01-01", latest: year + "-12-31" };
  if (Number(month) < 1 || Number(month) > 12) return;
  const end = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  if (day && (Number(day) < 1 || Number(day) > end)) return;
  return { earliest: year + "-" + month + "-" + (day || "01"), latest: year + "-" + month + "-" + (day || end) };
}

export function dateRange(value: string): DreamDateRange | undefined {
  const [from, to, extra] = value.split(/至|to|~|～|–|—/);
  const first = singleDateRange(from ?? "");
  if (to === undefined) return first;
  const last = singleDateRange(to);
  if (!extra && first && last && first.earliest <= last.latest) return { earliest: first.earliest, latest: last.latest };
}

/** 梦入梦、醒来那一刻所在的本地日历日，写成 2026-09-22。 */
export function dreamDay(instant?: string): string | undefined {
  if (!instant) return undefined;
  const date = new Date(instant);
  if (Number.isNaN(date.valueOf())) return instant.slice(0, 10);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

/** 「按人生阶段」的一组：阶段本身是标题，它也是一个能入梦的点；组里的行是阶段里的分岔。 */
export type DreamPointGroup = { key: string; title: string; stage?: DreamPointCandidate; points: DreamPointCandidate[] };

export function dreamPointGroups(points: DreamPointCandidate[]): DreamPointGroup[] {
  const groups = new Map<string, DreamPointGroup>();
  const other: DreamPointGroup = { key: "other", title: tr("其他时刻"), points: [] };
  for (const point of points) {
    const key = point.source.kind === "life-stage" ? point.source.pageId : point.stageId;
    if (!key) { other.points.push(point); continue; }
    let group = groups.get(key);
    if (!group) { group = { key, title: "", points: [] }; groups.set(key, group); }
    if (point.source.kind === "life-stage") { group.stage = point; group.title = point.title; }
    else { group.title ||= point.stageTitle || point.title; group.points.push(point); }
  }
  const end = (group: DreamPointGroup) => group.stage?.stageEnd ?? group.points[0]?.stageEnd ?? group.points[0]?.stageStart ?? "";
  return [...groups.values()].sort((a, b) => end(b).localeCompare(end(a))).concat(other.points.length ? [other] : []);
}

export function pointInput(run: DreamRun): DreamPointInput {
  const { source, title: _title, stageStart: _start, ...settings } = run.point;
  return { ...source, ...settings };
}

type Hypothesis = DreamReport["branches"][number]["timeline"][number];
export type PathNode = { id: string; year?: number; label: string; text: string; entry?: Hypothesis; date?: string; evidence?: DreamReport["actualPath"]["evidence"]; };
export type DreamLane = { id: string; title: string; nodes: PathNode[] };

/** 重新核对时提示要看的那一处。现实路径上的节点名字就是日期，这时只写一次。 */
export function focusHint(node: PathNode): string {
  return [...new Set([node.date, node.label].filter(Boolean))].join(" · ").slice(0, 300);
}

/** 分岔时存进入梦点的情境：推演要用整句。页面上只在它前面写「承接上一版的假设情境。」，再说一遍这句就重复了。 */
export function forkScenario(text: string): string {
  return `承接上一份梦境中的假设情境：${text}`.slice(0, 2400);
}

export function dreamLanes(run: DreamRun, report: DreamReport): DreamLane[] {
  const start = run.point.decisionAt.earliest;
  const real = report.actualTimeline?.filter(node => node.date >= start && node.finding.evidence.length)
    .sort((a, b) => a.date.localeCompare(b.date)) ?? [];
  return [{
    id: "actual", title: tr("现实"),
    nodes: real.length ? real.map((node, i) => ({ id: "actual-" + i, year: Number(node.date.slice(0, 4)), label: node.date, text: node.finding.text, date: node.date, evidence: node.finding.evidence }))
      : report.actualPath.evidence.length ? [{ id: "actual-path", label: tr("真实路径"), text: report.actualPath.text, evidence: report.actualPath.evidence }] : [],
  }, ...report.branches.map(branch => ({
    id: branch.id, title: branch.title,
    nodes: branch.timeline.map((entry, i) => {
      const year = entry.date ? Number(entry.date.slice(0, 4)) : Number(entry.horizon.match(/\b(?:19|20)\d{2}\b/)?.[0]);
      const bounded = Number.isFinite(year) && year >= Number(start.slice(0, 4)) && year <= Number((run.until ?? run.createdAt).slice(0, 4));
      return { id: branch.id + "-" + i, year: bounded ? year : undefined, label: entry.horizon, text: entry.review.revision ?? entry.possibility, entry, date: entry.date };
    }),
  }))];
}

/** 推送事件带来的数据。读不出来、或者不是一组键值时是 undefined，当作没有这次事件。 */
export function eventData<T extends object>(event: Event): T | undefined {
  let value: unknown;
  try { value = JSON.parse((event as MessageEvent).data); } catch { return undefined; }
  return value && typeof value === "object" ? (value as T) : undefined;
}
