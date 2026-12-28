import type { AgentQuote, AgentQuoteSegment, WikiRun } from "@the-way-here/shared";
import { useEffect, useState } from "react";
import { tr } from "../../shared/i18n";
import { groupAgentThreads, type AgentContext, type AgentThread, type OpenContextAgentRequest } from "./model";
import { blockStartLine, locateInMarkdown, revisionEditsOf, type RevisionEdit } from "./revision";

/** 聊聊：追问、要依据、找反例。纠正：用户说哪里不对，Agent 只给出改写提议，采纳后才生效。 */
export type AgentIntent = "chat" | "fix";

export function focusedSegment(quote: AgentQuote | undefined, focusKey?: string): AgentQuoteSegment | undefined {
  return quote?.segments.find((segment) => segment.key === focusKey);
}

/** 引用框里显示的话：聚焦到某一句就是那一句，否则是整块的预览。 */
export function quoteExcerpt(quote: AgentQuote, focusKey?: string): string {
  return focusedSegment(quote, focusKey)?.text || quote.excerpt;
}

export function quoteScope(quote: AgentQuote): string {
  return `${quote.crumb.split(" › ")[0]} · ${quote.title}`;
}

/** 从页面上的一个「聊聊」入口发起对话：带着这一块的内容、只读、带改写提议的目标。 */
export function quoteRequest(quote: AgentQuote, options: { intent?: AgentIntent; focusKey?: string; baseVersionId?: string } = {}): OpenContextAgentRequest {
  const intent = options.intent || "chat";
  const focusKey = options.focusKey ?? quote.focusKey;
  return {
    mode: "read",
    intent,
    quote: focusKey === quote.focusKey ? quote : { ...quote, focusKey },
    contextOverride: { scope: quoteScope(quote), title: quote.title, pageId: quote.pageId, summary: quote.excerpt, suggestions: [] },
    outputTarget: { kind: "page-revision", pageId: quote.pageId, label: quote.title, ...(options.baseVersionId ? { baseVersionId: options.baseVersionId } : {}) },
  };
}

/** 顶栏「聊聊」：读到哪一块就带哪一块；没有就回到整页对话，并清掉可能残留的旧引用。 */
export function topbarAgentRequest(context: AgentContext): OpenContextAgentRequest {
  if (!context.focus) return { dropQuote: true };
  return quoteRequest(context.focus, { intent: "chat", baseVersionId: context.focusBaseVersionId });
}

/** 带着某一块内容的那段对话；同一页上别的对话（比如给这封信换视角重读）不算。 */
export function boundQuoteThread(runs: WikiRun[] | undefined, pageId?: string): AgentThread | undefined {
  if (!pageId || !runs) return undefined;
  return groupAgentThreads(runs.filter((run) => run.contextQuote && run.contextPageId === pageId))[0];
}

/** 第一轮：整块内容当背景资料带进对话，并说明只围绕这一块。 */
export function quotePrompt(quote: AgentQuote, focusKey: string | undefined, intent: AgentIntent, request: string): string {
  const focus = focusedSegment(quote, focusKey);
  return [
    "以下是用户点「聊聊」时正在读的一块内容，是系统随对话带入的背景资料，不是用户已经说过的话：",
    `- 所在位置：${quote.crumb}`,
    `- 正在聊：${quote.title}`,
    "- 对应知识页面：",
    quote.pageId,
    "",
    "【正在聊的内容】",
    quote.content,
    ...(focus ? ["", `【此刻聚焦的一句】${focus.label}`, focus.text] : []),
    "",
    "这次对话只围绕这一块内容：回答时以它为准；需要证据时可以只读检索它引到的页面和来源，但不要把它所在的整页、别的主线、别的信或人物、以及整个知识库的内容拉进来当作背景。",
    ...(quote.kind === "person" ? ["「卡片上的信息（只读参考）」只是界面摘要，改写只能针对「人物页正文」里的文字。"] : []),
    ...(intent === "fix" ? ["用户这一轮想纠正其中不准确的地方：先用一两句话回应，再按约定给出改写提议。", ""] : []),
    "用户这次想说：",
    request.trim(),
  ].join("\n");
}

/** 后面每一轮：对话里已经有整块内容，只在用户的话前面提醒一句现在聊的是哪一块、是不是在纠正。 */
export function quoteFollowUpPrefix(quote: AgentQuote, focusKey: string | undefined, intent: AgentIntent): string {
  const focus = focusedSegment(quote, focusKey);
  const where = focus ? `（现在聊的是「${quote.title}」里的：${focus.label}）` : `（现在聊的是「${quote.title}」）`;
  return intent === "fix" ? `${where}\n（这一轮用户想纠正，按约定给出改写提议）` : where;
}

const CHAT_CHIPS = {
  line: ["这条主线最关键的转折是什么？", "哪句话你最没把握？", "有没有反例？"],
  take: ["为什么这么判断？给我看依据", "有没有反例？", "这对我现在意味着什么？"],
  stage: ["这一段当时发生了什么？", "有没有反例？"],
  rule: ["这个做法我用过吗？", "能换成更小的一步吗？"],
  letter: ["这封信是根据哪些记录写的？", "哪一段最可能写偏了？"],
  paragraph: ["这段是根据哪些记录写的？", "哪里最可能写偏了？"],
  person: ["我们之间最关键的一次是什么？", "为什么把 TA 归在这个角色？", "有没有我漏记的经历？"],
  role: ["为什么把 TA 归在这个角色？", "有没有证据说明不是？"],
  section: ["这一块是根据哪些记录写的？", "哪里最可能写偏了？"],
};
const FIX_CHIPS = ["不是这样，其实", "说得太绝对了", "只是偶尔，不是一直", "时间或事实不对"];

/** 输入框上面的几个起头：按正在聊的是哪一块、聚焦到哪一句、是想聊还是想纠正来换。 */
export function quoteChips(quote: AgentQuote, focusKey: string | undefined, intent: AgentIntent): string[] {
  if (intent === "fix") return FIX_CHIPS.map((chip) => tr(chip));
  const focus = focusedSegment(quote, focusKey);
  const set = !focus ? CHAT_CHIPS[quote.kind]
    : focus.kind === "take" ? CHAT_CHIPS.take
      : focus.kind === "stage" ? CHAT_CHIPS.stage
        : focus.kind === "rule" ? CHAT_CHIPS.rule
          : focus.kind === "paragraph" ? CHAT_CHIPS.paragraph
            : /角色|关系|role|relationship/i.test(focus.label) ? CHAT_CHIPS.role : CHAT_CHIPS.section;
  return set.map((chip) => tr(chip));
}

/** 页面高亮自己那一块时用：聊哪一句，页面上对应的那句跟着亮。 */
export const QUOTE_FOCUS_EVENT = "agent-quote-focus";

export function focusQuoteOnPage(pageId: string | undefined, key: string | undefined): void {
  window.dispatchEvent(new CustomEvent(QUOTE_FOCUS_EVENT, { detail: { pageId, key } }));
}

/** 当前正被对话聚焦的那一句；不在这些页面里的聚焦不当回事。关掉对话时清空。 */
export function useQuoteFocus(pageIds: readonly string[]): { pageId: string; key?: string } | undefined {
  const [focus, setFocus] = useState<{ pageId: string; key?: string }>();
  const scope = pageIds.join("\n");
  useEffect(() => {
    const listen = (event: Event) => {
      const detail = (event as CustomEvent<{ pageId?: string; key?: string }>).detail;
      setFocus(detail?.pageId ? { pageId: detail.pageId, key: detail.key } : undefined);
    };
    const clear = () => setFocus(undefined);
    window.addEventListener(QUOTE_FOCUS_EVENT, listen);
    window.addEventListener("hide-inspector", clear);
    return () => { window.removeEventListener(QUOTE_FOCUS_EVENT, listen); window.removeEventListener("hide-inspector", clear); };
  }, []);
  return focus && scope.split("\n").includes(focus.pageId) ? focus : undefined;
}

/** 把一段普通 Markdown 压成读得出来的文字，像页面卡片上显示的那样。 */
export function plainCardText(value: string): string {
  return value
    .replace(/\[\[([^\]|]+?)(?:\|([^\]]+))?\]\]/g, (_match, target: string, label?: string) => label || target)
    .replace(/\[([^\]]+)]\([^)]*\)/g, "$1")
    .replace(/[*_`>#]/g, "")
    .replace(/^\s*(?:[-+] |\d{1,3}[.)]\s*)/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** 把页面正文按二级、三级标题切成小节；没有标题的整页算一节。 */
export function markdownSections(markdown: string): Array<{ heading: string; body: string }> {
  const cleaned = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
  const sections: Array<{ heading: string; body: string }> = [];
  let heading = "";
  let lines: string[] = [];
  const push = () => { if (lines.join("\n").trim()) sections.push({ heading, body: lines.join("\n").trim() }); };
  for (const line of cleaned.split(/\r?\n/)) {
    const match = /^#{2,3}\s+(.+?)\s*#*\s*$/.exec(line);
    if (match) { push(); heading = match[1]!; lines = []; continue; }
    if (/^#\s+/.test(line)) continue;
    lines.push(line);
  }
  push();
  return sections;
}

/** 一封回信的正文段落：标题、依据那部分不算；每段成一段可单独聊的引用。 */
export function letterQuoteParts(markdown: string): { paragraphs: string[]; content: string } {
  const sections = markdownSections(markdown).filter((section) => !/^(?:依据|证据|来源|Evidence|Sources?)$/i.test(section.heading));
  const paragraphs: string[] = [];
  for (const section of sections) {
    for (const block of section.body.split(/\n\s*\n/)) {
      const text = plainCardText(block);
      if (text) paragraphs.push(text);
    }
  }
  return { paragraphs, content: paragraphs.join("\n\n") };
}

/** 一封信的引用：按段聊，每段一段可聚焦的引用。 */
export function letterQuote(input: { pageId: string; title: string; crumb: string; markdown: string }): AgentQuote {
  const parts = letterQuoteParts(input.markdown);
  const segments: AgentQuoteSegment[] = parts.paragraphs.map((text, index) => ({ key: `para-${index + 1}`, kind: "paragraph", label: tr("第 ${n} 段", { n: index + 1 }), text }));
  const content = parts.content || plainCardText(input.markdown);
  const first = parts.paragraphs[0] || input.title;
  return { kind: "letter", pageId: input.pageId, crumb: input.crumb, title: input.title, content, excerpt: first.length > 120 ? `${first.slice(0, 120).trimEnd()}…` : first, segments };
}

/** 一个人物页的引用：按页面里的小节分块聊。卡片上的名字、别名、关系角色只作参考，正文才是可改写的部分。 */
export function personQuote(input: { pageId: string; title: string; crumb: string; aliases: string[]; role?: string; excerpt: string; markdown: string }): AgentQuote {
  const sections = markdownSections(input.markdown);
  const segments: AgentQuoteSegment[] = [];
  const body: string[] = [];
  sections.forEach((section, index) => {
    const text = plainCardText(section.body);
    if (!text) return;
    const label = section.heading || tr("正文");
    segments.push({ key: `section-${index}`, kind: "section", label, text });
    body.push(`【${label}】\n${text}`);
  });
  if (!segments.length) {
    const text = plainCardText(input.markdown);
    if (text) {
      segments.push({ key: "section-0", kind: "section", label: tr("正文"), text });
      body.push(`【${tr("正文")}】\n${text}`);
    }
  }
  const meta = [
    tr("姓名：${name}", { name: input.title }),
    input.aliases.length ? tr("别名：${names}", { names: input.aliases.join("、") }) : "",
    input.role ? tr("关系角色：${role}", { role: input.role }) : "",
  ].filter(Boolean);
  const content = [`【卡片上的信息（只读参考）】`, ...meta, "", `【人物页正文】`, body.join("\n\n")].join("\n").trim();
  const excerpt = input.excerpt.length > 120 ? `${input.excerpt.slice(0, 120).trimEnd()}…` : input.excerpt;
  return { kind: "person", pageId: input.pageId, crumb: input.crumb, title: input.title, content, excerpt: excerpt || input.title, segments };
}

export type PageTrace = { run: WikiRun; runId: string; type: "rev" | "doubt"; key?: string; line?: number; excerpt: string; at: string; edits: RevisionEdit[] };

function segmentKeyFor(segments: AgentQuoteSegment[] | undefined, needle: string): string | undefined {
  return segments?.find((segment) => locateInMarkdown(segment.text, needle) || locateInMarkdown(needle, segment.text))?.key;
}

/** 页面上留下的痕迹：采纳过的改写和标成存疑的句子。只列现在还能在页面（或当前显示的版本）里找到原文的，页面后来被重建、对不上的不再显示。 */
export function pageTraces(runs: WikiRun[] | undefined, pageId: string | undefined, markdown: string | undefined, segments?: AgentQuoteSegment[], elsewhere: string[] = []): PageTrace[] {
  if (!runs || !pageId || !markdown) return [];
  const candidates = [markdown, ...elsewhere];
  const traces: PageTrace[] = [];
  for (const run of runs) {
    const target = run.outputTarget;
    const decision = run.result?.revision?.decision;
    if (target?.kind !== "page-revision" || target.pageId !== pageId || (decision !== "adopted" && decision !== "kept")) continue;
    const edits = revisionEditsOf(run);
    if (!edits) continue;
    for (const edit of edits) {
      const needle = decision === "adopted" ? edit.revised : edit.original;
      let range: { markdown: string; start: number; end: number } | undefined;
      for (const candidate of candidates) {
        const found = locateInMarkdown(candidate, needle);
        if (found) { range = { markdown: candidate, ...found }; break; }
      }
      if (!range) continue;
      traces.push({ run, runId: run.id, type: decision === "adopted" ? "rev" : "doubt", key: segmentKeyFor(segments, edit.original) ?? segmentKeyFor(segments, edit.revised), line: blockStartLine(range.markdown, range.start), excerpt: needle.slice(0, 60), at: run.result?.revision?.at || run.updatedAt, edits });
    }
  }
  return traces.sort((a, b) => a.at.localeCompare(b.at));
}

export const quoteContextFor = (quote: AgentQuote): AgentContext => ({ scope: quoteScope(quote), title: quote.title, pageId: quote.pageId, summary: quote.excerpt, suggestions: [] });
