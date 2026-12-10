import { tr } from "../../shared/i18n";
import type { StructuredCard } from "@the-way-here/shared";

const calibrationKeywords = /边界|反例|不适用|不能|避免|代价|限制|风险|区分|boundar|counterexample|does not apply|avoid|cost|limit|risk|distinguish/i;

export function plainInsightText(value: string): string {
  return value
    .replace(/\[\[([^\]|]+?)(?:\|([^\]]+))?\]\]/g, (_match, target: string, label?: string) => label || target)
    .replace(/\[([^\]]+)]\([^)]*\)/g, "$1")
    .replace(/[*_`>#]/g, "")
    .replace(/^\s*(?:[-+] |\d+[.)]\s*)/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function insightCardDetail(card: StructuredCard, preferredHeadings: string[] = []): string {
  const preferred = preferredHeadings
    .map((heading) => card.sections.find((section) => section.heading.includes(heading)))
    .find(Boolean);
  return plainInsightText(preferred?.body || card.sections[0]?.body || card.excerpt);
}

export function insightSectionText(card: StructuredCard, heading: string): string {
  const section = card.sections.find((candidate) => candidate.heading.includes(heading));
  return plainInsightText(section?.body || "");
}

export function insightCoreJudgment(card: StructuredCard): string {
  return insightSectionText(card, "核心判断") || insightSectionText(card, "Core judgment") || plainInsightText(card.excerpt) || tr("这条主线还没有形成独立的核心判断。");
}

export function insightExcerpt(value: string, length = 150): string {
  const text = plainInsightText(value);
  return text.length > length ? `${text.slice(0, length).trim()}…` : text;
}

function firstSentence(text: string): string {
  return text.split("。")[0]?.trim() || text.trim();
}

/** 流程里用箭头连起来的几步；最后一步只取第一句，后面的解释不挤在箭头上。 */
export function cycleSegments(cycle: StructuredCard): string[] {
  const parts = insightSectionText(cycle, "循环").split("→").map((part) => part.trim()).filter(Boolean);
  return parts.map((part, index) => index === parts.length - 1 ? firstSentence(part) : part);
}

/** 一个循环的四个环节：触发是流程的第一步，惯性反应是后面几步，代价和有效中断各读自己的小节。 */
export function cycleRows(cycle: StructuredCard): Array<[string, string]> {
  const segments = cycleSegments(cycle);
  const unsolved = () => tr("还没有从记录里整理出这一段。");
  return [
    ["触发", segments[0] ?? unsolved()],
    ["惯性反应", segments.slice(1).join(" → ") || unsolved()],
    ["代价", insightSectionText(cycle, "代价") || unsolved()],
    ["有效中断", insightSectionText(cycle, "中断") || unsolved()],
  ];
}

export function mentalModelPanels(body: string): { summary: string; calibration: string } {
  const text = plainInsightText(body);
  const sentences = text.split(/(?<=[。！？；.!?])/).map((sentence) => sentence.trim()).filter(Boolean);
  const calibration = sentences.filter((sentence) => calibrationKeywords.test(sentence)).join("");
  return {
    summary: sentences.filter((sentence) => !calibrationKeywords.test(sentence)).join("") || text,
    calibration: calibration || tr("这份总览还没有单独写出边界或反例；打开完整模型后，可以继续核对和补充。"),
  };
}
