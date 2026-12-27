import type { AgentQuote, AgentQuoteSegment } from "@the-way-here/shared";
import { tr } from "../../shared/i18n";
import { insightQuoteParts, kindName, type Insight, type InsightModel } from "./insights-model";

/** 一条主线或线索卡片点「聊聊」时带上的那一块：只这一条判断的结论、来龙去脉、现在的做法和牵着的线索名。 */
export function insightQuote(insight: Insight, model?: InsightModel): AgentQuote {
  const clues = insight.kind === "line" && model ? (model.lineClues.get(insight.id) ?? []) : [];
  const parts = insightQuoteParts(insight, clues);
  const segments: AgentQuoteSegment[] = [];
  if (parts.take) segments.push({ key: "take", kind: "take", label: tr("这一句判断"), text: parts.take });
  parts.stages.forEach((stage, index) => segments.push({ key: `stage-${index}`, kind: "stage", label: stage.label, text: stage.text }));
  if (parts.rule) segments.push({ key: "rule", kind: "rule", label: parts.rule.label, text: parts.rule.text, ...(parts.rule.pageId !== insight.pageId ? { pageId: parts.rule.pageId } : {}) });
  const content = [
    `【${insight.title}】`,
    `【类型】${tr(kindName(insight.kind))}`,
    parts.take ? `【这一句判断】${parts.take}` : "",
    ...parts.stages.map((stage) => `【来龙去脉 · ${stage.label}】${stage.text}`),
    parts.rule ? `【${parts.rule.label}】${parts.rule.text}` : "",
    clues.length ? `【牵着的线索】${clues.map((clue) => clue.title).join("、")}` : "",
  ].filter(Boolean).join("\n");
  return {
    kind: "line",
    pageId: insight.pageId,
    crumb: `${tr("理解自己")} › ${insight.title}`,
    title: insight.title,
    content,
    excerpt: parts.take || parts.stages[0]?.text || insight.title,
    segments,
  };
}
