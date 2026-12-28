import type {
  KnowledgeOverviewView,
  OverviewAsk,
  OverviewDimension,
  OverviewEvidenceRef,
  OverviewItem,
  OverviewItemKind,
  OverviewStage,
  OverviewWeightParts,
  WikiPage,
  WikiPageSummary,
} from "@the-way-here/shared";
import { extractWikiLinks, type WikiIndex } from "@the-way-here/wiki-core";
import { buildLifeMap } from "./life-map.js";
import { buildToday } from "./today.js";

const DAY_MS = 86_400_000;
const MAX_SHORT_LABEL = 8;
const MAX_ASKS = 6;
const MAX_EVIDENCE_REFS = 8;
const MAX_ASK_FIELD = 1200;

function clipText(value: string, limit = MAX_ASK_FIELD): string {
  return value.length > limit ? `${value.slice(0, limit).trim()}…` : value;
}

const BASE_WEIGHT: Record<OverviewItemKind, number> = {
  line: 30, cycle: 30, system: 26, model: 28, people: 24, event: 20, ask: 30,
};

const SUMMARY_PATTERNS: Record<Exclude<OverviewItemKind, "ask">, RegExp> = {
  line: /核心判断|判断|定义|结论/,
  event: /一句话定义|核心|定义|背景/,
  cycle: /循环定义|循环|触发|定义/,
  system: /当前定义|定义|核心/,
  model: /模型定义|定义|核心判断/,
  people: /定义|核心|主要/,
};

type StageInterval = { start: number; end: number };

type StageContext = {
  stages: OverviewStage[];
  intervals: Map<string, StageInterval>;
  stageIds: Set<string>;
  eventStage: Map<string, string>;
};

type StageVote = { votes: Map<string, number>; touched: Set<string> };

function cleanTitle(title: string): string {
  return title.replace(/^\d{1,3}[\s.、]+/, "").trim() || title;
}

export function overviewShortLabel(title: string): string {
  let value = cleanTitle(title);
  const fromTo = value.match(/^从(.+?)(?:到|走向)(.+)$/);
  if (fromTo) value = fromTo[2]!.replace(/^的/, "");
  if (value.includes("：") || value.includes(":")) {
    const right = value.split(/[：:]/).at(-1)?.trim();
    if (right) value = right;
  }
  if (value.length > MAX_SHORT_LABEL && value.includes("-")) {
    const first = value.split("-")[0]?.trim();
    if (first && first.length >= 2) value = first;
  }
  value = value.replace(/[（(][^）)]*[）)]/g, "").trim();
  const comma = value.split(/[，,]/)[0]?.trim();
  if (comma && comma.length >= 2 && comma.length <= MAX_SHORT_LABEL) value = comma;
  if (value.length > MAX_SHORT_LABEL) {
    const after = value.split("后").slice(1).join("后").trim();
    if (after.length >= 2 && after.length < value.length) value = after;
  }
  if (value.length > MAX_SHORT_LABEL && value.includes("的")) {
    const parts = value.split("的");
    const tail = parts.at(-1)?.trim() || "";
    const head = parts.slice(0, -1).join("的").trim();
    if (tail.length >= 4 && tail.length <= MAX_SHORT_LABEL) value = tail;
    else if (head.length >= 2 && head.length <= MAX_SHORT_LABEL) value = head;
  }
  if (value.length > MAX_SHORT_LABEL && value.includes("与")) {
    const [before, ...rest] = value.split("与");
    const after = rest.join("与").trim();
    if (after.length >= 4 && after.length <= MAX_SHORT_LABEL) value = after;
    else if ((before?.trim().length ?? 0) >= 2 && before!.trim().length <= MAX_SHORT_LABEL) value = before!.trim();
  }
  if (value.length > MAX_SHORT_LABEL) value = value.slice(0, MAX_SHORT_LABEL);
  return value || cleanTitle(title).slice(0, MAX_SHORT_LABEL);
}

function isoDate(value?: string): string | undefined {
  if (!value) return undefined;
  const match = value.match(/((?:19|20)\d{2})[-./年](\d{1,2})(?:[-./月](\d{1,2}))?/);
  if (!match) return undefined;
  const month = Number(match[2]);
  const day = match[3] ? Number(match[3]) : 1;
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  return `${match[1]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function dateFromText(value?: string): string | undefined {
  if (!value) return undefined;
  return [...value.matchAll(/(?:19|20)\d{2}\s*[-./年]\s*\d{1,2}(?:\s*[-./月]\s*\d{1,2})?/g)]
    .map((match) => isoDate(match[0]))
    .find(Boolean);
}

function dayNumber(date: string): number {
  const [year, month, day] = date.slice(0, 10).split("-").map(Number);
  return Math.floor(Date.UTC(year!, (month || 1) - 1, day || 1) / DAY_MS);
}

function recencyScore(latestDate: string | undefined, now: Date): number {
  if (!latestDate) return 0;
  const days = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY_MS) - dayNumber(latestDate);
  if (!Number.isFinite(days)) return 0;
  if (days <= 30) return 16;
  if (days <= 90) return 12;
  if (days <= 180) return 8;
  if (days <= 365) return 4;
  return 0;
}

function monthNumber(date: string): number {
  const [year, month] = date.split("-").map(Number);
  return year! * 12 + ((month || 1) - 1);
}

function parseStageInterval(range: string, page: WikiPageSummary): StageInterval | undefined {
  const source = range || [page.start, page.end].filter(Boolean).join(" — ");
  if (!source) return undefined;
  const tokens = [...source.matchAll(/((?:19|20)\d{2})(?:\s*[.\-/年]\s*(\d{1,2})(?!\d))?/g)]
    .map((match) => ({ year: Number(match[1]), month: match[2] ? Number(match[2]) : undefined }))
    .filter((token) => token.year >= 1900 && token.year <= 2100);
  if (!tokens.length) return undefined;
  const first = tokens[0]!;
  const last = tokens[tokens.length - 1]!;
  const current = /至今|现在|current|present/i.test(source);
  const firstMonth = Math.min(12, Math.max(1, first.month ?? 1));
  if (tokens.length === 1) {
    return { start: first.year * 12 + firstMonth - 1, end: current ? Number.POSITIVE_INFINITY : first.year * 12 + 11 };
  }
  const lastMonth = Math.min(12, Math.max(1, last.month ?? (current ? 1 : 12)));
  return { start: first.year * 12 + firstMonth - 1, end: current ? Number.POSITIVE_INFINITY : last.year * 12 + lastMonth - 1 };
}

function stageForDate(date: string | undefined, context: StageContext): string | undefined {
  if (!date) return undefined;
  const month = monthNumber(date);
  const candidates = context.stages.filter((stage) => {
    const interval = context.intervals.get(stage.id);
    return interval && interval.start <= month && month <= interval.end;
  });
  if (candidates.length) {
    candidates.sort((a, b) => Number(a.lane > 0) - Number(b.lane > 0)
      || (context.intervals.get(b.id)!.start - context.intervals.get(a.id)!.start)
      || b.order - a.order);
    return candidates[0]!.id;
  }
  const before = context.stages
    .filter((stage) => context.intervals.get(stage.id)?.start !== undefined && context.intervals.get(stage.id)!.start <= month)
    .sort((a, b) => context.intervals.get(b.id)!.start - context.intervals.get(a.id)!.start);
  if (before.length) return before[0]!.id;
  return context.stages[0]?.id;
}

function buildStageContext(index: WikiIndex): StageContext {
  const lifeMap = buildLifeMap(index);
  const shorts = new Map<string, number>();
  const stages: OverviewStage[] = lifeMap.stages.map((stage, order) => {
    const base = stage.page.title.split(/[：:]/)[0]!.trim();
    let short = base.replace(/\s*阶段$/, "").trim() || base || stage.page.title;
    const seen = shorts.get(short) ?? 0;
    shorts.set(short, seen + 1);
    if (seen) short = `${short} ${seen + 1}`;
    return {
      id: stage.page.id,
      pageId: stage.page.id,
      relativePath: stage.page.relativePath,
      title: stage.page.title,
      short,
      range: stage.range,
      summary: stage.focus || stage.page.excerpt,
      excerpt: stage.page.excerpt,
      current: stage.current,
      lane: stage.lane,
      order,
    };
  });
  if (!stages.length) {
    stages.push({
      id: "__all__",
      title: "一路走来",
      short: "一路走来",
      range: "",
      summary: "把已有理解放在一条路上。",
      current: true,
      lane: 0,
      order: 0,
    });
  }
  const intervals = new Map<string, StageInterval>();
  const eventStage = new Map<string, string>();
  for (const [order, stage] of lifeMap.stages.entries()) {
    const interval = parseStageInterval(stage.range, stage.page);
    if (interval) intervals.set(stages[order]!.id, interval);
    for (const event of stage.relatedEvents) eventStage.set(event.id, stages[order]!.id);
  }
  return { stages, intervals, stageIds: new Set(stages.map((stage) => stage.id)), eventStage };
}

function cleanMarkdown(value: string): string {
  return value
    .replace(/\[\[([^\]|]+?)(?:\|([^\]]+))?\]\]/g, (_raw, target: string, label?: string) => label || target)
    .replace(/\[([^\]]+)]\([^)]*\)/g, "$1")
    .replace(/!\[[^\]]*]\([^)]*\)/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/[*_`>#]/g, "")
    .replace(/^\s*(?:[-+*]|\d+[.)])\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

function firstParagraph(value: string): string {
  return value.split(/\n\s*\n/).map(cleanMarkdown).find(Boolean) || cleanMarkdown(value);
}

function summaryFor(kind: Exclude<OverviewItemKind, "ask">, page: WikiPage): string {
  const section = page.sections.find((candidate) => SUMMARY_PATTERNS[kind].test(candidate.heading));
  const body = section?.body || page.excerpt || "";
  const paragraph = firstParagraph(body);
  return paragraph.length > 220 ? `${paragraph.slice(0, 220).trim()}…` : paragraph;
}

function importanceScore(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    if (raw >= 5) return 8;
    if (raw >= 4) return 4;
    if (raw >= 3) return 1;
    return 0;
  }
  if (typeof raw === "string") {
    const value = raw.trim().toLowerCase();
    if (value === "high" || value === "5") return 8;
    if (value === "medium" || value === "4") return 4;
    if (value === "low" || value === "3") return 1;
  }
  return 0;
}

function sourceKey(value: string): string {
  return value.trim().replace(/\\/g, "/").replace(/\.md$/i, "").toLowerCase();
}

function buildSourceLookup(index: WikiIndex): Map<string, WikiPageSummary> {
  const lookup = new Map<string, WikiPageSummary>();
  for (const page of index.list({ sources: true })) {
    for (const key of [page.id, page.relativePath, page.title, page.id.split("/").at(-1), page.relativePath.split("/").at(-1)]) {
      if (!key) continue;
      lookup.set(sourceKey(key), page);
    }
  }
  return lookup;
}

function sourceToRef(value: string, lookup: Map<string, WikiPageSummary>): OverviewEvidenceRef {
  const resolved = lookup.get(sourceKey(value)) || lookup.get(sourceKey(value.split(/[\\/]/).at(-1) || value));
  if (resolved) {
    return {
      id: resolved.id,
      title: resolved.title,
      date: dateFromText(resolved.title) || dateFromText(resolved.id),
      isSource: true,
    };
  }
  const title = value.split(/[\\/]/).at(-1)!.replace(/\.md$/i, "");
  return { title, date: dateFromText(title) || dateFromText(value), isSource: /原始知识库|sources?\//i.test(value) };
}

function evidenceRefsFor(page: WikiPage, lookup: Map<string, WikiPageSummary>, index: WikiIndex): OverviewEvidenceRef[] {
  const refs: OverviewEvidenceRef[] = [];
  const seen = new Set<string>();
  const add = (ref: OverviewEvidenceRef) => {
    const key = ref.id ? `id:${ref.id}` : `title:${ref.title.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    refs.push(ref);
  };
  for (const link of page.outgoingLinks) {
    const target = link.resolvedId ? index.getSummary(link.resolvedId) : undefined;
    if (target?.isSource) add({ id: target.id, title: target.title, date: dateFromText(target.title) || dateFromText(target.id), isSource: true });
  }
  const explicit = page.properties.evidence_sources;
  const explicitValues = Array.isArray(explicit) ? explicit : typeof explicit === "string" && explicit.trim() ? [explicit] : [];
  for (const value of explicitValues) {
    if (typeof value !== "string" || !value.trim()) continue;
    add(sourceToRef(value, lookup));
  }
  for (const value of page.sources) {
    if (!value || /^wiki(\s+synthesis)?$/i.test(value.trim())) continue;
    add(sourceToRef(value, lookup));
  }
  if (!refs.length) {
    for (const link of page.outgoingLinks) {
      const target = link.resolvedId ? index.getSummary(link.resolvedId) : undefined;
      if (target?.category === "events") add({ id: target.id, title: target.title, date: target.start, isSource: false });
    }
  }
  return refs.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
}

function stageVotes(page: WikiPage, context: StageContext, evidenceDates: string[] = []): StageVote {
  const votes = new Map<string, number>();
  const touched = new Set<string>();
  const add = (id: string | undefined, value: number) => {
    if (!id || !context.stageIds.has(id)) return;
    touched.add(id);
    votes.set(id, (votes.get(id) || 0) + value);
  };
  const linkedStages = new Set<string>();
  const linkedEvents = new Set<string>();
  for (const link of page.outgoingLinks) {
    const target = link.resolvedId;
    if (!target) continue;
    if (context.stageIds.has(target)) linkedStages.add(target);
    const eventStage = context.eventStage.get(target);
    if (eventStage) linkedEvents.add(eventStage);
  }
  for (const stageId of linkedStages) add(stageId, 6);
  const eventCounts = new Map<string, number>();
  for (const stageId of linkedEvents) eventCounts.set(stageId, (eventCounts.get(stageId) || 0) + 1);
  for (const [stageId, count] of eventCounts) add(stageId, Math.min(count, 3) * 2);

  const incomingStages = new Set<string>();
  const incomingEvents = new Set<string>();
  for (const incoming of page.incomingLinks) {
    if (context.stageIds.has(incoming.id)) incomingStages.add(incoming.id);
    const eventStage = context.eventStage.get(incoming.id);
    if (eventStage) incomingEvents.add(eventStage);
  }
  for (const stageId of incomingStages) add(stageId, 4);
  const incomingEventCounts = new Map<string, number>();
  for (const stageId of incomingEvents) incomingEventCounts.set(stageId, (incomingEventCounts.get(stageId) || 0) + 1);
  for (const [stageId, count] of incomingEventCounts) add(stageId, Math.min(count, 4));

  const dated = evidenceDates.filter(Boolean).sort();
  const startDate = isoDate(page.start) || dated[0];
  const endDate = isoDate(page.end) || dated.at(-1);
  add(stageForDate(startDate, context), 3.5);
  add(stageForDate(endDate, context), 1.5);
  return { votes, touched };
}

function pickAnchor(vote: StageVote, context: StageContext, anchoredCounts: Map<string, number>): string {
  let best: string | undefined;
  let bestVotes = -1;
  let bestCount = Number.POSITIVE_INFINITY;
  let bestOrder = -1;
  for (const [stageId, value] of vote.votes) {
    scoreCandidate(stageId, value);
  }
  function scoreCandidate(stageId: string, value: number) {
    const count = anchoredCounts.get(stageId) || 0;
    const order = context.stages.find((stage) => stage.id === stageId)?.order ?? 0;
    if (value > bestVotes || (value === bestVotes && (count < bestCount || (count === bestCount && order < bestOrder)))) {
      best = stageId;
      bestVotes = value;
      bestCount = count;
      bestOrder = order;
    }
  }
  if (!best) return context.stages.at(-1)?.id || "";
  return best;
}

function spanStageIds(touched: Set<string>, anchor: string, context: StageContext): string[] {
  const orders = [...touched, anchor]
    .map((stageId) => context.stages.findIndex((stage) => stage.id === stageId))
    .filter((index) => index >= 0);
  if (!orders.length) return anchor ? [anchor] : [];
  const min = Math.min(...orders);
  const max = Math.max(...orders);
  return context.stages.slice(min, max + 1).map((stage) => stage.id);
}

function computeWeight(
  kind: OverviewItemKind,
  input: { evidenceCount: number; latestDate?: string; spanCount: number; incomingCount: number; importance: number; now: Date },
): { weight: number; parts: OverviewWeightParts } {
  const base = BASE_WEIGHT[kind];
  const evidence = Math.min(input.evidenceCount, 8) * 3;
  const recent = recencyScore(input.latestDate, input.now);
  const span = Math.min(Math.max(0, input.spanCount - 1), 3) * 5;
  const links = Math.min(input.incomingCount, 8) * 1.5;
  const importance = Math.min(Math.max(0, input.importance), 8);
  const weight = Math.min(100, Math.round(base + evidence + recent + span + links + importance));
  return { weight, parts: { base, evidence, recent, span, links, importance } };
}

function isOverviewPage(page: WikiPageSummary): boolean {
  const fileName = page.relativePath.split("/").at(-1) || "";
  return !/总览|索引|模板/.test(page.title) && !/总览|索引|模板/.test(fileName);
}

function modelPageSelection(index: WikiIndex): { pages: WikiPageSummary[]; legacy?: { page: WikiPage; headings: Array<{ heading: string; body: string }> } } {
  const all = index.list({ category: "mental-models" });
  const individual = all.filter((page) => isOverviewPage(page));
  const overview = all.find((page) => /总览/.test(page.title));
  const individualFull = individual.map((page) => index.get(page.id)).filter((page): page is WikiPage => Boolean(page));
  if (individualFull.some((page) => page.sections.some((section) => section.heading === "模型定义"))) {
    return { pages: individual };
  }
  if (overview) {
    const full = index.get(overview.id);
    const numbering = /^[一二三四五六七八九十]+、/;
    const sections = (full?.sections || [])
      .filter((section) => section.level === 2 && numbering.test(section.heading))
      .map((section) => ({ heading: section.heading, body: section.body }));
    if (sections.length) return { pages: [], legacy: { page: full!, headings: sections } };
  }
  return { pages: individual };
}

function legacyModelEvidence(page: WikiPage, body: string, lookup: Map<string, WikiPageSummary>, index: WikiIndex): OverviewEvidenceRef[] {
  const linkTargets = new Map<string, string | undefined>();
  for (const link of page.outgoingLinks) {
    linkTargets.set(link.target, link.resolvedId);
    linkTargets.set(link.raw, link.resolvedId);
  }
  const refs: OverviewEvidenceRef[] = [];
  const seen = new Set<string>();
  for (const link of extractWikiLinks(body)) {
    const targetId = linkTargets.get(link.target) || linkTargets.get(link.raw);
    if (!targetId) continue;
    const target = index.getSummary(targetId);
    if (!target?.isSource) continue;
    const key = `id:${target.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    refs.push({ id: target.id, title: target.title, date: dateFromText(target.title) || dateFromText(target.id), isSource: true });
  }
  return refs.length ? refs : evidenceRefsFor(page, lookup, index);
}

function buildItemFromPage(
  index: WikiIndex,
  page: WikiPage,
  kind: Exclude<OverviewItemKind, "ask">,
  dimension: OverviewDimension,
  context: StageContext,
  sourceLookup: Map<string, WikiPageSummary>,
  anchoredCounts: Map<string, number>,
  now: Date,
): OverviewItem {
  const title = cleanTitle(page.title);
  const evidence = evidenceRefsFor(page, sourceLookup, index);
  const evidenceCount = evidence.length;
  let stageId: string;
  let stageIds: string[];
  if (kind === "event" && context.eventStage.has(page.id)) {
    stageId = context.eventStage.get(page.id)!;
    stageIds = [stageId];
  } else {
    const vote = stageVotes(page, context, evidence.map((item) => item.date).filter((date): date is string => Boolean(date)));
    stageId = pickAnchor(vote, context, anchoredCounts);
    stageIds = spanStageIds(vote.touched, stageId, context);
  }
  anchoredCounts.set(stageId, (anchoredCounts.get(stageId) || 0) + 1);
  const latestDate = isoDate(page.end) || isoDate(page.start) || dateFromText(page.title);
  const incomingCount = page.incomingLinks.filter((incoming) => !incoming.isSource).length;
  const importance = importanceScore(page.properties.importance);
  const { weight, parts } = computeWeight(kind, {
    evidenceCount, latestDate, spanCount: stageIds.length, incomingCount, importance, now,
  });
  const summary = summaryFor(kind, page);
  return {
    id: page.id,
    pageId: page.id,
    relativePath: page.relativePath,
    title,
    short: overviewShortLabel(title),
    summary,
    excerpt: page.excerpt,
    kind,
    dimension,
    stageId,
    stageIds,
    weight,
    weightParts: parts,
    evidenceCount,
    evidence: evidence.slice(0, MAX_EVIDENCE_REFS),
    relatedIds: [],
    start: isoDate(page.start),
    end: isoDate(page.end),
    latestDate,
  };
}

function buildItemFromLegacyModel(
  index: WikiIndex,
  overviewPage: WikiPage,
  section: { heading: string; body: string },
  context: StageContext,
  sourceLookup: Map<string, WikiPageSummary>,
  anchoredCounts: Map<string, number>,
  now: Date,
): OverviewItem {
  const title = cleanTitle(section.heading.replace(/^[一二三四五六七八九十]+、/, "").trim());
  const evidence = legacyModelEvidence(overviewPage, section.body, sourceLookup, index);
  const vote = stageVotes(overviewPage, context, evidence.map((item) => item.date).filter((date): date is string => Boolean(date)));
  const stageId = pickAnchor(vote, context, anchoredCounts);
  anchoredCounts.set(stageId, (anchoredCounts.get(stageId) || 0) + 1);
  const stageIds = spanStageIds(vote.touched, stageId, context);
  const latestDate = isoDate(overviewPage.end) || isoDate(overviewPage.start) || dateFromText(overviewPage.title);
  const incomingCount = overviewPage.incomingLinks.filter((incoming) => !incoming.isSource).length;
  const summary = firstParagraph(section.body);
  const { weight, parts } = computeWeight("model", {
    evidenceCount: evidence.length, latestDate, spanCount: stageIds.length, incomingCount, importance: 0, now,
  });
  return {
    id: `${overviewPage.id}#${section.heading}`,
    pageId: overviewPage.id,
    relativePath: overviewPage.relativePath,
    title,
    short: overviewShortLabel(title),
    summary: summary.length > 220 ? `${summary.slice(0, 220).trim()}…` : summary,
    excerpt: overviewPage.excerpt,
    kind: "model",
    dimension: "model",
    stageId,
    stageIds,
    weight,
    weightParts: parts,
    evidenceCount: evidence.length,
    evidence: evidence.slice(0, MAX_EVIDENCE_REFS),
    relatedIds: [],
    start: isoDate(overviewPage.start),
    end: isoDate(overviewPage.end),
    latestDate,
  };
}

function buildAskItems(
  index: WikiIndex,
  context: StageContext,
  anchoredCounts: Map<string, number>,
): OverviewItem[] {
  const today = buildToday(index);
  const asks: OverviewItem[] = [];
  const prompts = [...today.conversationPrompts]
    .sort((a, b) => b.weight - a.weight || b.links.length - a.links.length || a.title.localeCompare(b.title, "zh-CN"))
    .slice(0, MAX_ASKS);
  for (const prompt of prompts) {
    const linked = prompt.links
      .map((link) => link.resolvedId ? index.getSummary(link.resolvedId) : undefined)
      .filter((page): page is WikiPageSummary => Boolean(page));
    const primary = linked.find((page) => !["state", "maintenance", "home"].includes(page.category)) || linked[0];
    const primaryFull = primary ? index.get(primary.id) : undefined;
    let stageId: string | undefined;
    if (primaryFull) {
      if (context.stageIds.has(primaryFull.id)) stageId = primaryFull.id;
      else if (context.eventStage.has(primaryFull.id)) stageId = context.eventStage.get(primaryFull.id);
      else {
        const vote = stageVotes(primaryFull, context);
        stageId = vote.votes.size ? pickAnchor(vote, context, anchoredCounts) : undefined;
      }
    }
    stageId = stageId || context.stages.at(-1)?.id || "";
    anchoredCounts.set(stageId, (anchoredCounts.get(stageId) || 0) + 1);
    const evidence: OverviewEvidenceRef[] = prompt.links.slice(0, MAX_EVIDENCE_REFS).map((link) => {
      const target = link.resolvedId ? index.getSummary(link.resolvedId) : undefined;
      return {
        id: target?.id,
        title: target ? cleanTitle(target.title) : link.label || link.target,
        date: target ? (target.start || target.end || dateFromText(target.title)) : dateFromText(link.label),
        isSource: Boolean(target?.isSource),
      };
    });
    const ask: OverviewAsk = {
      question: clipText(prompt.question),
      currentUnderstanding: clipText(prompt.currentUnderstanding),
      reason: clipText(prompt.reason),
      unknown: clipText(prompt.unknown),
    };
    const base = 30;
    const evidencePart = Math.min(evidence.length, 8) * 3;
    const recent = 0;
    const span = 0;
    const links = Math.min(prompt.weight, 5) * 2;
    const importance = Math.max(0, Math.min(5, prompt.weight)) * 1.6;
    const weight = Math.min(100, Math.round(base + evidencePart + links + importance));
    const title = cleanTitle(prompt.title);
    asks.push({
      id: `ask:${prompt.id}`,
      pageId: primary?.id,
      relativePath: primary?.relativePath,
      title,
      short: overviewShortLabel(title),
      summary: prompt.question,
      excerpt: primary?.excerpt,
      kind: "ask",
      dimension: "ask",
      stageId,
      stageIds: [stageId],
      weight,
      weightParts: { base, evidence: evidencePart, recent, span, links, importance: Math.round(importance) },
      evidenceCount: prompt.links.filter((link) => Boolean(link.resolvedId)).length || prompt.links.length,
      evidence,
      relatedIds: [],
      ask,
    });
  }
  if (asks.length) return asks;
  const signals = today.focusCandidates.slice(0, Math.min(3, MAX_ASKS));
  for (const signal of signals) {
    const linked = signal.links
      .map((link) => link.resolvedId ? index.getSummary(link.resolvedId) : undefined)
      .filter((page): page is WikiPageSummary => Boolean(page));
    const primary = linked.find((page) => !["state", "maintenance", "home"].includes(page.category)) || linked[0];
    const primaryFull = primary ? index.get(primary.id) : undefined;
    let stageId: string | undefined;
    if (primaryFull) {
      if (context.stageIds.has(primaryFull.id)) stageId = primaryFull.id;
      else if (context.eventStage.has(primaryFull.id)) stageId = context.eventStage.get(primaryFull.id);
      else {
        const vote = stageVotes(primaryFull, context);
        stageId = vote.votes.size ? pickAnchor(vote, context, anchoredCounts) : undefined;
      }
    }
    stageId = stageId || context.stages.at(-1)?.id || "";
    anchoredCounts.set(stageId, (anchoredCounts.get(stageId) || 0) + 1);
    const ask: OverviewAsk = {
      question: signal.judgment,
      currentUnderstanding: signal.judgment,
      reason: signal.reason || signal.observation,
      unknown: signal.observation,
    };
    const evidence: OverviewEvidenceRef[] = signal.links.slice(0, MAX_EVIDENCE_REFS).map((link) => {
      const target = link.resolvedId ? index.getSummary(link.resolvedId) : undefined;
      return { id: target?.id, title: target ? cleanTitle(target.title) : link.label || link.target, date: target?.start, isSource: Boolean(target?.isSource) };
    });
    const title = cleanTitle(signal.name);
    const weight = Math.min(100, Math.round(40 + Math.min(evidence.length, 4) * 4 + (signal.score || 0) / 5));
    asks.push({
      id: `ask:signal:${signal.id}`,
      pageId: primary?.id,
      relativePath: primary?.relativePath,
      title,
      short: overviewShortLabel(title),
      summary: signal.judgment,
      excerpt: primary?.excerpt,
      kind: "ask",
      dimension: "ask",
      stageId,
      stageIds: [stageId],
      weight,
      weightParts: { base: 40, evidence: Math.min(evidence.length, 4) * 4, recent: 0, span: 0, links: Math.round((signal.score || 0) / 5), importance: 0 },
      evidenceCount: evidence.length,
      evidence,
      relatedIds: [],
      ask,
    });
  }
  return asks;
}

function linkRelated(items: OverviewItem[], index: WikiIndex): void {
  const byPage = new Map<string, OverviewItem[]>();
  for (const item of items) {
    if (!item.pageId) continue;
    const list = byPage.get(item.pageId) || [];
    list.push(item);
    byPage.set(item.pageId, list);
  }
  for (const item of items) {
    if (!item.pageId) continue;
    const page = index.get(item.pageId);
    if (!page) continue;
    const related = new Set<string>();
    for (const link of page.outgoingLinks) {
      const targets = link.resolvedId ? byPage.get(link.resolvedId) : undefined;
      targets?.forEach((target) => { if (target.id !== item.id) related.add(target.id); });
    }
    for (const incoming of page.incomingLinks) {
      const targets = byPage.get(incoming.id);
      targets?.forEach((target) => { if (target.id !== item.id) related.add(target.id); });
    }
    item.relatedIds = [...related].slice(0, 12);
  }
}

export function buildKnowledgeOverview(index: WikiIndex, now = new Date()): KnowledgeOverviewView {
  const context = buildStageContext(index);
  const sourceLookup = buildSourceLookup(index);
  const anchoredCounts = new Map<string, number>();
  const items: OverviewItem[] = [];
  const groups: Array<[Exclude<OverviewItemKind, "ask">, OverviewDimension, "personal-lines" | "events" | "cycles" | "systems" | "relationship-roles"]> = [
    ["line", "line", "personal-lines"],
    ["event", "line", "events"],
    ["cycle", "cycle", "cycles"],
    ["system", "system", "systems"],
    ["people", "people", "relationship-roles"],
  ];
  const seenPages = new Set<string>();
  for (const [kind, dimension, category] of groups) {
    const pages = index.list({ category }).filter((page) => isOverviewPage(page) && !seenPages.has(page.id));
    for (const summary of pages) {
      const page = index.get(summary.id);
      if (!page) continue;
      seenPages.add(page.id);
      items.push(buildItemFromPage(index, page, kind, dimension, context, sourceLookup, anchoredCounts, now));
    }
  }
  const models = modelPageSelection(index);
  for (const summary of models.pages) {
    if (seenPages.has(summary.id)) continue;
    const page = index.get(summary.id);
    if (!page) continue;
    seenPages.add(page.id);
    items.push(buildItemFromPage(index, page, "model", "model", context, sourceLookup, anchoredCounts, now));
  }
  if (models.legacy) {
    for (const section of models.legacy.headings) {
      items.push(buildItemFromLegacyModel(index, models.legacy.page, section, context, sourceLookup, anchoredCounts, now));
    }
  }
  const asks = buildAskItems(index, context, anchoredCounts);
  items.push(...asks);
  linkRelated(items, index);
  for (const ask of asks) {
    if (!ask.pageId) continue;
    const targets = items.filter((item) => item.pageId === ask.pageId && item.id !== ask.id).map((item) => item.id);
    ask.relatedIds = [...new Set([...ask.relatedIds, ...targets])].slice(0, 12);
  }
  return {
    stages: context.stages,
    items,
    meta: {
      pageCount: index.list({ sources: false }).length,
      sourceCount: index.list({ sources: true }).length,
    },
  };
}
