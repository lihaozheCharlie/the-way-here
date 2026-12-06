import { DreamInputError, resolveDreamPoint } from "@the-way-here/life-views";
import type { DreamPoint, DreamPointCandidate, DreamPointDescription, DreamStartInput, WikiPageSummary } from "@the-way-here/shared";
import { datesIn, dreamRecordDate, type WikiIndex } from "@the-way-here/wiki-core";
import type { DreamStore } from "../../modules/dreams/dream-store.js";

export function localDate() {
  const today = new Date();
  return [today.getFullYear(), today.getMonth() + 1, today.getDate()].map(n => String(n).padStart(2, "0")).join("-");
}

export function horizonDate(start: string, horizon: DreamStartInput["point"]["horizon"]) {
  const today = localDate();
  if (!horizon || horizon === "now") return today;
  const [year, month, day] = start.split("-").map(Number) as [number, number, number];
  const endYear = year + (horizon === "one-year" ? 1 : 3);
  const lastDay = new Date(Date.UTC(endYear, month, 0)).getUTCDate();
  const end = new Date(Date.UTC(endYear, month - 1, Math.min(lastDay, day))).toISOString().slice(0, 10);
  return end < today ? end : today;
}

export function evidenceAvailability(point: DreamPoint, pages: WikiPageSummary[], until: string) {
  const { earliest, latest } = point.decisionAt;
  const sources = pages.flatMap(page => {
    const date = dreamRecordDate(page);
    return date ? [{ page, date }] : [];
  });
  const later = (date: string) => date > latest && date <= until;
  const supplement = datesIn(point.supplement ?? "").some(later);
  const aftermathDates = datesIn(point.aftermath ?? "");
  const aftermath = !!point.aftermath && (aftermathDates.length ? aftermathDates.some(later) : latest < until);
  return {
    before: sources.filter(({ page, date }) => (!page.importChannel || page.importChannel === "files") && date < earliest && (!page.end || page.end < earliest)).length + Number(!!point.situation),
    after: sources.filter(({ date }) => later(date)).length + Number(aftermath) + Number(supplement),
    sourceDates: Object.fromEntries(sources.map(({ page, date }) => [page.id, date])),
  };
}

export function checkDreamTopic(point: DreamPoint) {
  if (/自杀|自伤|自残|亲人离世|重病去世|重大疾病/.test([point.title, point.question, ...point.alternatives ?? []].join(" "))) {
    throw new DreamInputError("这个时刻更适合聊聊。你可以从现在最想说的事开始。");
  }
}

export const discoveryKey = ({ source }: DreamPointCandidate) => source.kind + ":" + ("pageId" in source ? source.pageId : source.pointId);

export function conversationPoint(id: string, point: DreamPointDescription) {
  return { source: { kind: "conversation" as const, pointId: id }, title: point.title, notes: { situation: point.situation },
    reason: point.situation?.slice(0, 240), suggestedDecisionAt: point.decisionAt };
}

export async function resolvePoint(store: DreamStore, input: DreamStartInput, index: WikiIndex) {
  let saved: DreamPointDescription | undefined;
  if ("pointId" in input.point) {
    const library = await store.collection(input.knowledgeBaseId);
    saved = (input.point.kind === "conversation" ? library.conversations : library.descriptions)?.[input.point.pointId];
  }
  return resolveDreamPoint(index, input.point, localDate(), saved);
}
