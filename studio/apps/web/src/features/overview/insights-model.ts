import { tr } from "../../shared/i18n";
import type { useDemoLabels } from "../../shared/i18n";
import type { SectionedPageView, StructuredCard, WikiPageSummary } from "@the-way-here/shared";
import { resolveThinkingModels, type ThinkingModel } from "../knowledge/thinking-models";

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

/** 种子文档的小节名中英各一个，按哪一个找到都算。 */
const seedEnglishHeading: Record<string, string> = { "核心判断": "Core judgment", "循环": "The loop", "代价": "costs", "中断": "Break point" };

export function insightSectionText(card: StructuredCard, heading: string): string {
  const english = seedEnglishHeading[heading];
  const section = card.sections.find((candidate) => candidate.heading.includes(heading) || (english && candidate.heading.includes(english)));
  return plainInsightText(section?.body || "");
}

type DemoSections = Pick<ReturnType<typeof useDemoLabels>, "sections">;

/** 演示库的英文界面用种子文档的对应小节；其余知识库直接用卡片自带的小节。 */
export function presentedCard(card: StructuredCard, demo: DemoSections): StructuredCard {
  const english = demo.sections(card.id, card.excerpt);
  return english ? { ...card, sections: english } : card;
}

export function presentedModel(model: ThinkingModel, cards: StructuredCard[] | undefined, demo: DemoSections): StructuredCard {
  const card = cards?.find((item) => item.id === model.pageId);
  return presentedCard({ id: model.pageId, title: model.title, excerpt: card?.excerpt ?? model.excerpt ?? "", sections: model.sections }, demo);
}

export function insightCoreJudgment(card: StructuredCard): string {
  return insightSectionText(card, "核心判断") || insightSectionText(card, "Core judgment") || plainInsightText(card.excerpt) || tr("这条主线还没有形成独立的核心判断。");
}

export function insightExcerpt(value: string, length = 150): string {
  const text = plainInsightText(value);
  return text.length > length ? `${text.slice(0, length).trim()}…` : text;
}

function firstSentence(text: string): string {
  return text.split(/。|[.!?](?=\s|$)/)[0]?.trim() || text.trim();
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

/* ── 线索长卷：四类判断并成一张图 ───────────────────────── */

export type InsightKind = "line" | "cycle" | "system" | "model";
export type SectionRole = "verdict" | "structure" | "action" | "evidence" | "links" | "narrative";
export const INSIGHT_KINDS: readonly InsightKind[] = ["line", "cycle", "system", "model"];

export type InsightSection = { heading: string; body: string; role: SectionRole; chars: number; listLike: boolean; hasTable: boolean };
/** `date` 是 YYYY-MM-DD，没有就空串；`when` 是原文写法，如 2003.04.05。 */
export type InsightSource = { id: string; label: string; date: string; when: string };
export type Insight = {
  /** 页面里唯一，线索按钮用它。旧库的模型共用一页，id 是小节标题，不等于页面地址。 */
  id: string;
  pageId: string;
  kind: InsightKind;
  title: string;
  /** 证据跨度的两头，YYYY-MM-DD。页面属性写了起止就用它；只写了更新日期的，取它引到的记录里最早和最晚的日子。 */
  start?: string;
  end?: string;
  /** 页面属性里的更新日期，没写时是文件的修改日期。 */
  updatedAt?: string;
  /** 各节正文字数之和。 */
  chars: number;
  /** 按页面顺序。 */
  sections: InsightSection[];
  /** 第一个 role 为 verdict 的小节。 */
  lead?: InsightSection;
  /** lead 的第一段；没有 lead 时退回卡片的 excerpt。 */
  verdict: string;
  /** 指向其他判断的链接，去重，按出现顺序。 */
  links: Record<InsightKind, string[]>;
  /** 指向非判断页面的链接，去重。 */
  sources: InsightSource[];
};
export type InsightModel = {
  all: Insight[];
  byId: Map<string, Insight>;
  /** 主线按 start 升序再按标题；其余按 updatedAt 降序再按标题。 */
  ofKind: Record<InsightKind, Insight[]>;
  lines: Insight[];
  /** 至少被一条主线链接到的非主线判断 id。 */
  attached: Set<string>;
  /** 没被主线牵到的循环、系统、模型，按循环、系统、模型分组，组内沿用 ofKind 的顺序。 */
  leftover: Insight[];
  /** 反向：哪些判断链接到了这个 id。 */
  linkedTo: Map<string, Set<string>>;
  /** 有起止日期的判断里最早的 start 到最晚的 end 加一个月，换算成年。 */
  span: { from: number; to: number };
};

type DemoLabels = Pick<ReturnType<typeof useDemoLabels>, "sections" | "heading" | "title" | "excerpt" | "englishDocument">;
type ModelCard = StructuredCard & { pageId: string };

export type InsightCards = { line: StructuredCard[]; cycle: StructuredCard[]; system: StructuredCard[]; model: StructuredCard[] };
export type InsightCardsInput = { lines?: StructuredCard[]; cycles?: StructuredCard[]; systems?: StructuredCard[]; modelCards?: StructuredCard[]; legacyModels?: SectionedPageView; pages?: WikiPageSummary[]; demo: DemoLabels };

/** 四个卡片来源有一个还没到就返回 undefined，页面据此继续等。旧库的模型总览是可选的，没有它不算没加载完。 */
export function presentInsightCards(input: InsightCardsInput): InsightCards | undefined {
  const { lines, cycles, systems, modelCards, legacyModels, demo } = input;
  if (!lines || !cycles || !systems || !modelCards) return undefined;
  // 演示库的英文小节直接带着 [[目标|文字]]，没有换成页面链接：按页面索引把它们换成 /page/ 地址，线索才取得到。
  const resolve = input.pages ? wikiLinkResolver(input.pages, demo.title) : undefined;
  const presented = (card: StructuredCard): StructuredCard => {
    const shown = presentedCard(card, demo);
    return resolve ? { ...shown, sections: shown.sections.map((section) => ({ ...section, body: resolve(section.body) })) } : shown;
  };
  const present = (card: StructuredCard): StructuredCard => ({ ...presented(card), title: demo.heading(card.id, card.excerpt) || demo.title(card.title), excerpt: demo.excerpt(card.id, card.excerpt) });
  const models: ModelCard[] = resolveThinkingModels(modelCards, legacyModels).map((model) => {
    const page = modelCards.find((card) => card.id === model.pageId);
    const sections = presented({ id: model.pageId, title: model.title, excerpt: page?.excerpt ?? model.excerpt ?? "", sections: model.sections }).sections;
    return { id: model.key, title: (page && demo.heading(page.id, page.excerpt)) || demo.title(model.title), excerpt: insightExcerpt(sections.map((section) => `${section.heading}\n${section.body}`).join("\n\n"), 120), sections, pageId: model.pageId, updatedAt: page?.updatedAt };
  });
  return { line: lines.map(present), cycle: cycles.map(present), system: systems.map(present), model: models };
}

const wikiLink = /\[\[([^\]|]+?)(?:\|([^\]]+))?\]\]/g;

/** 把 [[目标|文字]] 换成 [文字](/page/地址)。目标按地址、文件名、标题或别名在页面索引里对，对不上或对不准的只留文字。
 *  `localized` 给出标题在当前语言下的写法：演示库的英文小节里，链接目标已经换成了英文标题。 */
export function wikiLinkResolver(pages: WikiPageSummary[], localized: (title: string) => string = (title) => title): (markdown: string) => string {
  const index = new Map<string, WikiPageSummary[]>();
  // 文件名和标题常常是同一个词：同一页在同一个名字下只记一次，不然会被当成有歧义。
  const add = (name: string | undefined, page: WikiPageSummary) => {
    if (!name) return;
    const found = index.get(name) ?? [];
    if (!found.some((item) => item.id === page.id)) index.set(name, [...found, page]);
  };
  for (const page of pages) {
    add(page.id, page);
    add(page.id.split("/").at(-1), page);
    add(page.title, page);
    add(localized(page.title), page);
    for (const alias of page.aliases ?? []) add(alias, page);
  }
  return (markdown) => markdown.replace(wikiLink, (_raw, target: string, label?: string) => {
    const name = target.split("#", 1)[0]!.trim();
    const text = (label || target.split("#").at(-1) || name).trim();
    const found = index.get(name);
    return found?.length === 1 ? `[${text}](/page/${found[0]!.id.split("/").map(encodeURIComponent).join("/")})` : text;
  });
}

// 小节标题按关键词归类，先查到的算数：links、verdict、evidence、action、structure，都不中就是 narrative。
// 中英各认一份：演示库在英文界面下小节标题会换成英文。英文的短词前面卡词边界，免得 reaction 里的 action 被当成「怎么做」。
const sectionRoles: ReadonlyArray<readonly [SectionRole, RegExp]> = [
  ["links", /关联|链接|相关(?!证据|记录)|延伸阅读|\b(?:links?|related|see also|connections?)/i],
  ["verdict", /判断|定义|目标|说明|\b(?:judg(?:e)?ment|definition|goal|about (?:this|the))/i],
  ["evidence", /证据|记录|出处|资料|\b(?:evidence|sources?|records?|references?|logs?|history)/i],
  ["action", /怎么做|做法|行动|操作|规则|步骤|中断|修正|要求|验收|标准|下一步|可执行|提醒|复查|清单|任务|模板|建议|练习|\b(?:how to|actions?|operat\w*|rules?|steps?|practice|interrupt|break|fixes|corrections?|requirements?|criteria|checklists?|reminders?|templates?)/i],
  ["structure", /触发|惯性|反应|代价|有效|循环|机制|适用|边界|解释|风险|组成|结构|约束|面板|工具|状态|\b(?:triggers?|reflex|reactions?|costs?|works?|loops?|mechanisms?|boundar\w*|risks?|structures?|constraints?|panels?|states?|tools?|explain\w*|compos\w*|effective|appl(?:y|ies|ication|icable)\w*)/i],
];

export function classifySection(heading: string): SectionRole {
  return sectionRoles.find(([, pattern]) => pattern.test(heading))?.[0] ?? "narrative";
}

// 日期写成「年 + 月/12」的小数，长卷上的年份条按它定位。
const writtenDate = /(\d{4})[.\-_年/](\d{1,2})[.\-_月/](\d{1,2})日?/g;

/** 月份 1 到 12、日期 1 到 31 之外的都不算，免得把编号当成日子。 */
function isoDate(text: string | undefined): string | undefined {
  for (const [, year, month, day] of text?.matchAll(writtenDate) ?? []) {
    if (Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= 31) return `${year}-${month!.padStart(2, "0")}-${day!.padStart(2, "0")}`;
  }
  return undefined;
}

function yearOf(date: string | undefined): number | null {
  const iso = isoDate(date);
  return iso ? Number(iso.slice(0, 4)) + (Number(iso.slice(5, 7)) - 1) / 12 : null;
}

const pageLink = /\[([^\]]*)\]\((\/page\/[^)\s]+)[^)]*\)/g;

function pageIdOf(href: string): string {
  return href.replace(/^\/page\//, "").split("#")[0]!.split("/").map((segment) => {
    try { return decodeURIComponent(segment); }
    catch { return segment; }
  }).join("/");
}

/** `/page/地址` 回到页面地址。 */
export function pageIdFromHref(href: string): string {
  return pageIdOf(href);
}

/** 页面地址对应的判断。旧库的模型共用一页，落到第一个上，和取链接时一致。 */
export function insightAtPage(model: InsightModel, pageId: string): Insight | undefined {
  return model.all.find((insight) => insight.pageId === pageId);
}

export function firstParagraph(body: string): string {
  return body.split(/\n\s*\n/).map((part) => plainInsightText(part)).find(Boolean) || plainInsightText(body);
}

export function buildInsightModel(cards: InsightCards, pages: WikiPageSummary[] | undefined): InsightModel {
  const index = new Map((pages || []).map((page) => [page.id, page] as const));
  const byKind: Array<[InsightKind, StructuredCard[]]> = [["line", cards.line], ["cycle", cards.cycle], ["system", cards.system], ["model", cards.model]];
  const made: Insight[] = byKind.flatMap(([kind, list]) => list.map((card): Insight => {
    // 旧库的模型共用一页总览，卡片的 id 是小节标题，页面地址另带在 pageId 上。
    const pageId = kind === "model" && "pageId" in card && typeof card.pageId === "string" ? card.pageId : card.id;
    const page = index.get(pageId);
    const sections: InsightSection[] = card.sections.map((section) => {
      const lines = section.body.split("\n").filter((line) => line.trim());
      return {
        heading: section.heading, body: section.body, role: classifySection(section.heading), chars: plainInsightText(section.body).length,
        listLike: lines.filter((line) => /^\s*(?:[-*+]|\d+[.)])\s+|^\s*\|/.test(line)).length >= Math.max(2, lines.length * 0.5),
        hasTable: /^\s*\|/m.test(section.body),
      };
    });
    const lead = sections.find((section) => section.role === "verdict");
    return {
      id: card.id, pageId, kind, title: card.title,
      updatedAt: card.updatedAt ?? page?.modifiedAt?.slice(0, 10),
      chars: sections.reduce((total, section) => total + section.chars, 0), sections, lead,
      // 没有结论小节时取第一节的第一段；摘录把各节标题粘在正文前面，直接放大了不好读。
      verdict: (lead && firstParagraph(lead.body)) || firstParagraph(sections[0]?.body ?? "") || card.excerpt,
      links: { line: [], cycle: [], system: [], model: [] } as Record<InsightKind, string[]>,
      sources: [] as InsightSource[],
    };
  }));
  // 链接从各节正文的 [文字](/page/地址) 里取。目标是不是判断，按页面地址对得上来判断，不按目录名猜。
  const byPage = new Map<string, Insight>();
  for (const insight of made) if (!byPage.has(insight.pageId)) byPage.set(insight.pageId, insight);
  const linkedTo = new Map<string, Set<string>>();
  for (const insight of made) {
    const seen = new Set<string>();
    for (const section of insight.sections) {
      for (const [, label, href] of section.body.matchAll(pageLink)) {
        const pageId = pageIdOf(href!);
        const target = byPage.get(pageId);
        if (target?.id === insight.id || seen.has(pageId)) continue;
        seen.add(pageId);
        if (target) {
          insight.links[target.kind].push(target.id);
          if (!linkedTo.has(target.id)) linkedTo.set(target.id, new Set());
          linkedTo.get(target.id)!.add(insight.id);
        } else {
          const when = [label!, pageId].map((text) => text.match(writtenDate)?.[0]).find(Boolean) ?? "";
          insight.sources.push({ id: pageId, label: label || pageId.split("/").at(-1) || pageId, date: isoDate(when) ?? "", when });
        }
      }
    }
  }

  for (const insight of made) {
    // 判断页的属性里常常只写更新日期，没写起止：写了起止就用它，没写就取它引到的记录里最早和最晚的日子。
    const page = index.get(insight.pageId);
    const own = [isoDate(page?.start), isoDate(page?.end)];
    const dated = insight.sources.map((source) => source.date).filter(Boolean).sort();
    [insight.start, insight.end] = own[0] && own[1] ? own : [dated[0], dated.at(-1)];
  }

  const byTitle = (a: Insight, b: Insight) => a.title.localeCompare(b.title, "zh");
  // 主线按人生发生的先后排：证据最早的那条在最前面，排不出先后的留在最后。
  const byStart = (a: Insight, b: Insight) => (yearOf(a.start) ?? Infinity) - (yearOf(b.start) ?? Infinity) || byTitle(a, b);
  // 旧库的模型共用一页、更新时间相同，标题又是「一、二、三」的序号：这时保持页面里的先后，不按标题重排。
  const byUpdated = (a: Insight, b: Insight) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "") || (a.pageId === b.pageId ? 0 : byTitle(a, b));
  const ofKind: Record<InsightKind, Insight[]> = {
    line: made.filter((insight) => insight.kind === "line").sort(byStart),
    cycle: made.filter((insight) => insight.kind === "cycle").sort(byUpdated),
    system: made.filter((insight) => insight.kind === "system").sort(byUpdated),
    model: made.filter((insight) => insight.kind === "model").sort(byUpdated),
  };
  const all = INSIGHT_KINDS.flatMap((kind) => ofKind[kind]);
  const byId = new Map(all.map((insight) => [insight.id, insight]));

  const lines = ofKind.line;
  const attached = new Set(lines.flatMap((line) => (["cycle", "system", "model"] as const).flatMap((kind) => line.links[kind])));
  const leftover = (["cycle", "system", "model"] as const).flatMap((kind) => ofKind[kind]).filter((insight) => !attached.has(insight.id));
  const dated = all.filter((insight) => yearOf(insight.start) !== null && yearOf(insight.end) !== null);
  const span = dated.length
    ? { from: Math.min(...dated.map((insight) => yearOf(insight.start)!)), to: Math.max(...dated.map((insight) => yearOf(insight.end)!)) + 1 / 12 }
    : { from: 0, to: 0 };
  return { all, byId, ofKind, lines, attached, leftover, linkedTo, span };
}

export type ReadingPart = { section: InsightSection; wide: boolean; folded: boolean };

/** 读一条判断的骨架：lead 单独放大，blocks 是条目式的结构小节和「怎么做」，story 是成段长文，evidence 是证据小节。 */
export function readingParts(insight: Insight): { lead?: InsightSection; blocks: ReadingPart[]; story: InsightSection[]; evidence: InsightSection[] } {
  const leadIndex = insight.sections.findIndex((section) => section.role === "verdict");
  const rest = insight.sections.filter((_, at) => at !== leadIndex);
  // 骨架块只放条目式的或很短的小节。标题像要点、正文却是成段长文的，归到「展开叙述」里去。
  const proseLike = (section: InsightSection) => !section.listLike && section.chars > 200;
  const overlong = (section: InsightSection) => section.chars > (section.role === "action" ? 720 : 420);
  // 短的骨架块排在前面，独占整行的排在后面，格子中间才不会留空洞。
  const blocks = rest
    .filter((section) => section.role === "action" || (section.role === "structure" && !proseLike(section)))
    .map((section) => ({ section, wide: section.hasTable || proseLike(section) || overlong(section), folded: section.hasTable || overlong(section) }))
    .sort((a, b) => Number(a.wide) - Number(b.wide));
  return {
    lead: insight.sections[leadIndex],
    blocks,
    story: rest.filter((section) => section.role === "narrative" || section.role === "verdict" || (section.role === "structure" && proseLike(section))),
    evidence: rest.filter((section) => section.role === "evidence"),
  };
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  // 退到最近的一个停顿处再截，别把一个词切成两半。
  const at = Math.max(...["，", ",", "、", "→", " "].map((mark) => head.lastIndexOf(mark)));
  return (at >= 8 ? head.slice(0, at).replace(/[\s→]+$/, "") : head) + "…";
}

/** 取一小节里最先能读的一句话：一串短条目就并列前三条；开头是引出列表的半句话，就跳过去取第一条。 */
export function firstPoint(body: string, max = 26): string {
  const lines = String(body || "").split("\n").filter((line) => line.trim() && !/^#{1,6}\s|^\|/.test(line));
  const item = /^\s*(?:[-*+]|\d+[.)])\s+/;
  const bullets = lines.filter((line) => item.test(line)).map((line) => plainInsightText(line.replace(item, "")));
  const bare = bullets.map((text) => text.replace(/[。.；;]$/, ""));
  if (bullets.length >= 2 && bare.slice(0, 2).every((text) => text.length <= 8)) return clip(bare.slice(0, 3).join(tr("、")), max);
  const lead = lines.find((line) => !item.test(line));
  const text = lead !== undefined && !/[：:]\s*$/.test(plainInsightText(lead)) ? plainInsightText(lead) : (bullets[0] || plainInsightText(lines[0] || ""));
  const stop = text.search(/[。；;]|[.!?](?=\s|$)/);
  return clip(stop > 6 ? text.slice(0, stop) : text.replace(/[。.；;：:]\s*$/, ""), max);
}

/** 循环的一行流程：各结构小节各取一句当一步，中断点来自「怎么做」类的小节。 */
export function cycleFlow(insight: Insight): { steps: string[]; brk?: string } {
  const { blocks } = readingParts(insight);
  const steps = blocks.filter((part) => part.section.role === "structure" && !/有效|场景|works|cost/i.test(part.section.heading)).map((part) => firstPoint(part.section.body, 18)).filter(Boolean);
  const brk = blocks.filter((part) => part.section.role === "action").map((part) => firstPoint(part.section.body, 60)).find(Boolean);
  return brk ? { steps, brk } : { steps };
}

// 关系的叫法按「谁指向谁」的两类推出来，Wiki 里只记了「关联页面」，没有写方向含义。
const relationLabels: Record<InsightKind, Record<InsightKind, string>> = {
  line: { cycle: "推动它的循环", system: "它落在的现实", model: "它能用的模型", line: "相邻的主线" },
  cycle: { line: "它推动的主线", cycle: "一起出现的循环", system: "它扰动的现实", model: "能中断它的模型" },
  system: { line: "它属于的主线", cycle: "在这里反复的循环", system: "一起运转的系统", model: "管着它的模型" },
  model: { line: "它解释的主线", cycle: "它解释的循环", system: "它解释的现实", model: "相邻的模型" },
};
const kindNames: Record<InsightKind, string> = { line: "个人主线", cycle: "反复循环", system: "现实系统", model: "思维模型" };
const kindQuestions: Record<InsightKind, string> = { line: "哪条长期故事正在被澄清", cycle: "什么在反复，在哪里能中断", system: "现实现在怎样运转", model: "用什么判断" };

export function relationLabel(from: InsightKind, to: InsightKind): string {
  return relationLabels[from][to]!;
}
export function kindName(kind: InsightKind): string {
  return kindNames[kind]!;
}
export function kindQuestion(kind: InsightKind): string {
  return kindQuestions[kind]!;
}

export function evidenceRange(insight: Insight): { from: string; to: string } | undefined {
  const dates = insight.sources.map((source) => source.date).filter(Boolean).sort();
  return dates.length ? { from: dates[0]!, to: dates.at(-1)! } : undefined;
}

export function spanText(insight: Insight): string {
  const from = yearOf(insight.start), to = yearOf(insight.end);
  if (from === null || to === null) return "";
  const start = Math.floor(from), end = Math.floor(to);
  return start === end ? tr("${year} 年的记录", { year: start }) : tr("记录跨 ${from} — ${to}", { from: start, to: end });
}

export function spanPosition(date: string | undefined, span: { from: number; to: number }): number {
  const year = yearOf(date);
  if (year === null || span.to <= span.from) return 0;
  return Math.max(0, Math.min(1, (year - span.from) / (span.to - span.from)));
}

const readingKey = "twh:insights-reading";

/** 正在读的那一条，和读它的那张卡（一章，或一张没被主线牵到的小卡）。 */
export type Reading = { id: string; host: string };

/** 去看完整原文之前记下读到哪一条，回到这一页时接着读。 */
export function stageReading(reading: Reading): void {
  try { sessionStorage.setItem(readingKey, JSON.stringify(reading)); } catch { /* 存不下就回到长卷顶上。 */ }
}

export function storedReading(): Reading | undefined {
  try {
    const stored = JSON.parse(sessionStorage.getItem(readingKey) || "null") as Reading | null;
    if (typeof stored?.id === "string" && typeof stored.host === "string") return { id: stored.id, host: stored.host };
  } catch { /* 读不出就当没记过。 */ }
  return undefined;
}

/** 记下的那一条只在回到这一页时用一次。 */
export function clearReading(): void {
  try { sessionStorage.removeItem(readingKey); } catch { /* 没有可用的存储。 */ }
}
