import type { WikiPage, WikiPageSummary } from "@the-way-here/shared";
import { sourceRecordDate, sourceRecordType, type SourceRecordType } from "./source-model";

/** 手记里把生活记录分成四类；「全部」只是列表上的一个筛选。 */
export type RecordKind = "all" | SourceRecordType;

export const recordKinds: readonly SourceRecordType[] = ["notes", "ai", "photos", "bill"];

export const recordKindNames: Record<SourceRecordType, string> = { notes: "文字", ai: "对话", photos: "照片", bill: "账单" };

export type BookRecord = { page: WikiPageSummary; kind: SourceRecordType; date: Date };

export function recordKindFrom(value: string | null | undefined): RecordKind {
  return recordKinds.find((kind) => kind === value) ?? "all";
}

/** 按日子从近到远排；同一天按标题。 */
export function bookRecords(pages: WikiPageSummary[] | undefined): BookRecord[] {
  return (pages ?? [])
    .filter((page) => page.externalSource?.status !== "unavailable")
    .map((page) => ({ page, kind: sourceRecordType(page), date: sourceRecordDate(page) }))
    .sort((a, b) => b.date.getTime() - a.date.getTime() || a.page.title.localeCompare(b.page.title, "zh"));
}

export function recordDateLabel(date: Date): string {
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** 文件名常以日期开头；日子已经单独写出，标题里不再重复。 */
export function recordTitle(title: string): string {
  return title.replace(/^\d{4}-\d{2}-\d{2}\s*/, "").trim() || title;
}

/** 分栏阅读放不下长文：按段累计到约 45 行为止，其余交给「展开全文」。 */
export function readingExcerpt(markdown: string, maxLines = 45): { text: string; omitted: number } {
  const blocks = markdown.split(/\n\s*\n/).filter((block) => block.trim());
  const kept: string[] = [];
  let lines = 0;
  for (const block of blocks) {
    const blockLines = block.split("\n").reduce((total, line) => total + Math.max(1, Math.ceil(Array.from(line).length / 24)), 0);
    if (kept.length && lines + blockLines > maxLines) break;
    kept.push(block);
    lines += blockLines;
    if (lines > maxLines) break;
  }
  return { text: kept.join("\n\n"), omitted: blocks.length - kept.length };
}

export type RecordThread = { id: string; title: string; category: string };

const threadOrder: Record<string, number> = { entities: 0, "life-stages": 1, systems: 2, "personal-lines": 3, "mental-models": 4, cycles: 5, events: 6, letters: 7 };

/** 一篇记录牵出的线索：由它构建出来的人物、阶段、系统与回信，以及日记里连到的人。索引、人物分组和维护页只是目录，不算线索。 */
export function recordThreads(page: Pick<WikiPage, "incomingLinks" | "outgoingLinks">): RecordThread[] {
  const threads = new Map<string, RecordThread>();
  for (const item of page.incomingLinks) threads.set(item.id, { id: item.id, title: item.title, category: item.category });
  for (const link of page.outgoingLinks) {
    if (link.resolvedId && !threads.has(link.resolvedId)) threads.set(link.resolvedId, { id: link.resolvedId, title: link.label || link.target, category: "entities" });
  }
  return [...threads.values()]
    .filter((item) => item.category in threadOrder)
    .sort((a, b) => (threadOrder[a.category] ?? 0) - (threadOrder[b.category] ?? 0));
}
