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

export type InsightKind = "line" | "cycle" | "system" | "model";
export type SectionRole = "verdict" | "structure" | "action" | "evidence" | "links" | "narrative";
export const INSIGHT_KINDS: readonly InsightKind[] = ["line", "cycle", "system", "model"];
/** 挂在主线下面的三类。 */
export const ATTACHED_KINDS: readonly InsightKind[] = ["cycle", "system", "model"];

export type InsightSection = { heading: string; body: string; role: SectionRole };
/** `date` 是 YYYY-MM-DD，没有就空串；`when` 是原文写法，如 2003.04.05。 */
export type InsightSource = { id: string; label: string; date: string; when: string };
export type Insight = {
  /** 页面里唯一，线索按钮用它。旧库的模型共用一页，id 是小节标题，不等于页面地址。 */
  id: string;
  pageId: string;
  kind: InsightKind;
  title: string;
  /** 证据跨度的两头，YYYY-MM-DD。页面属性写了起点就用它；没写的，取它引到的记录里最早和最晚的日子。 */
  start?: string;
  end?: string;
  /** 页面属性里的更新日期，没写时是文件的修改日期。 */
  updatedAt?: string;
  /** 按页面顺序。 */
  sections: InsightSection[];
  /** 第一个 role 为 verdict 的小节。 */
  lead?: InsightSection;
  /** lead 的第一段；取不到时退回第一节的第一段，再退回卡片的 excerpt。 */
  verdict: string;
  /** 指向其他判断的链接，去重，按出现顺序。 */
  links: Record<InsightKind, string[]>;
  /** 指向非判断页面的链接，去重。 */
  sources: InsightSource[];
  /** 证据类小节里引到的非判断页面；没有证据小节时为空，显示依据时退回 sources。 */
  evidenceSources: InsightSource[];
};
export type InsightModel = {
  all: Insight[];
  byId: Map<string, Insight>;
  /** 主线按 start 升序，没有 start 的留在最后，再按标题；其余按 updatedAt 降序，同一页上的保持页面里的先后，别的再按标题。 */
  ofKind: Record<InsightKind, Insight[]>;
  lines: Insight[];
  /** 挂在一条主线下面的循环、系统、模型 id。 */
  attached: Set<string>;
  /** 每条主线挂着的线索，按循环、系统、模型分组，组内沿用 ofKind 的顺序。 */
  lineClues: Map<string, Insight[]>;
  /** 每条线索挂在哪条主线下：主线 id；没挂到的没有记录。 */
  hostOf: Map<string, string>;
  /** 没被主线牵到的循环、系统、模型，按循环、系统、模型分组，组内沿用 ofKind 的顺序。 */
  leftover: Insight[];
  /** 反向：哪些判断链接到了这个 id。 */
  linkedTo: Map<string, Set<string>>;
  /** 有起止日期的判断里最早的 start 到最晚的 end 加一个月，换算成年。 */
  span: { from: number; to: number };
};

type DemoLabels = Pick<ReturnType<typeof useDemoLabels>, "sections" | "heading" | "title" | "excerpt" | "englishDocument">;
/** 旧库的模型共用一页总览：id 是那一页里的小节标题，pageId 才是页面。 */
export type ModelCard = StructuredCard & { pageId: string };

export type InsightCards = { line: StructuredCard[]; cycle: StructuredCard[]; system: StructuredCard[]; model: ModelCard[] };
export type InsightCardsInput = { lines?: StructuredCard[]; cycles?: StructuredCard[]; systems?: StructuredCard[]; modelCards?: StructuredCard[]; legacyModels?: SectionedPageView; pages?: WikiPageSummary[]; demo: DemoLabels };

/** 四个卡片来源有一个还没到就返回 undefined，页面据此继续等。旧库的模型总览是可选的，没有它不算没加载完。 */
export function presentInsightCards(input: InsightCardsInput): InsightCards | undefined {
  const { lines, cycles, systems, modelCards, legacyModels, demo } = input;
  if (!lines || !cycles || !systems || !modelCards) return undefined;
  // 演示库的英文小节直接带着 [[目标|文字]]，没换成页面链接：按页面索引换成 /page/ 地址，线索才取得到。
  const resolve = input.pages ? wikiLinkResolver(input.pages, demo.title) : undefined;
  const presented = (card: StructuredCard): StructuredCard => {
    const shown = presentedCard(card, demo);
    return resolve ? { ...shown, sections: shown.sections.map((section) => ({ ...section, body: resolve(section.body) })) } : shown;
  };
  const present = (card: StructuredCard): StructuredCard => ({ ...presented(card), title: demo.heading(card.id, card.excerpt) || demo.title(card.title), excerpt: demo.excerpt(card.id, card.excerpt) });
  const resolved = resolveThinkingModels(modelCards, legacyModels);
  // 没有「##」小节的模型页取不出小节，但它也是一条判断：照常列进来，正文到整页里去补。
  const bare = modelCards
    .filter((card) => !card.sections.length && !resolved.some((model) => model.pageId === card.id) && !card.id.includes("总览") && !card.title.includes("总览"))
    .map((card) => ({ key: card.id, pageId: card.id, title: card.title, excerpt: card.excerpt, sections: [] }));
  const models: ModelCard[] = [...resolved, ...bare].map((model) => {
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

// 小节标题按关键词归类，先查到的算数。「关联页面」这类只是链接清单的小节只认整条标题就是它的；
// 「相关循环」「相关的反例」讲的是别处的判断，不是这一条的骨架，归叙述。英文的短词卡住词边界，免得 reaction 里的 action 被当成「怎么做」。
const sectionRoles: ReadonlyArray<readonly [SectionRole, RegExp]> = [
  ["links", /^(?:关联|相关)(?:页面|链接)?$|^链接$|^延伸阅读$|\b(?:links?|related|see also)$/i],
  ["verdict", /判断|定义|目标|^(?:模型|核心|一句话)?说明$|\b(?:judg(?:e)?ment|definition|goal|about (?:this|the))/i],
  ["evidence", /证据|记录|出处|资料|\b(?:evidence|sources?|records?|references?|logs?|history)/i],
  ["narrative", /^(?:相关|关联)/],
  // 「反复出现的行动缺口」讲的是问题，不是做法；「行动」不能把它也归成怎么做。
  ["action", /怎么做|做法|行动(?!缺口)|操作|规则|步骤|中断|修正|要求|验收|标准|下一步|可执行|提醒|复查|清单|任务|模板|建议|练习|版本|追责|\b(?:how to|actions?|operat\w*|rules?|steps?|practice|interrupt|break|fixes|corrections?|requirements?|criteria|checklists?|reminders?|templates?)/i],
  ["structure", /触发|惯性|反应|代价|有效|循环|机制|适用|边界|解释|风险|组成|结构|约束|面板|工具|状态|缺口|\b(?:triggers?|reflex|reactions?|costs?|works?|loops?|mechanisms?|boundar\w*|risks?|structures?|constraints?|panels?|states?|tools?|explain\w*|compos\w*|effective|appl(?:y|ies|ication|icable)\w*)/i],
];

// 按日期起头的小节是某次更新或样本，归叙述；即使标题里碰巧有「任务」「中断」这样的词。
const datedHeading = /^\d{4}[.\-年]\d{1,2}/;

export function classifySection(heading: string): SectionRole {
  const matched = sectionRoles.find(([, pattern]) => pattern.test(heading))?.[0] ?? "narrative";
  if (datedHeading.test(heading.trim()) && matched !== "links" && matched !== "verdict" && matched !== "evidence") return "narrative";
  return matched;
}

const writtenDate = /(\d{4})[.\-_年/](\d{1,2})[.\-_月/](\d{1,2})日?/g;

/** 原文里写的日期换成 YYYY-MM-DD。月份 1 到 12、日期 1 到 31 之外的都不算，免得把编号当成日子。 */
function isoDate(text: string | undefined): string | undefined {
  for (const [, year, month, day] of text?.matchAll(writtenDate) ?? []) {
    if (Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= 31) return `${year}-${month!.padStart(2, "0")}-${day!.padStart(2, "0")}`;
  }
  return undefined;
}

/** 文件的修改时间是 UTC 时刻，换成这台电脑的日历日，和界面里别的日期一个算法。 */
function localDay(iso: string | undefined): string | undefined {
  const date = iso ? new Date(iso) : undefined;
  return date && !Number.isNaN(date.getTime()) ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}` : undefined;
}

function yearOf(date: string | undefined): number | null {
  const iso = isoDate(date);
  return iso ? Number(iso.slice(0, 4)) + (Number(iso.slice(5, 7)) - 1) / 12 : null;
}

const pageLink = /\[([^\]]*)\]\((\/page\/[^)\s]+)[^)]*\)/g;

/** `/page/地址` 回到页面地址。 */
export function pageIdFromHref(href: string): string {
  return href.replace(/^\/page\//, "").split("#")[0]!.split("/").map((segment) => {
    try { return decodeURIComponent(segment); }
    catch { return segment; }
  }).join("/");
}

/** 页面地址对应的判断。旧库的模型共用一页，落到页上的第一个。 */
export function insightAtPage(model: InsightModel, pageId: string): Insight | undefined {
  return model.all.find((insight) => insight.pageId === pageId);
}

function firstParagraph(body: string): string {
  return body.split(/\n\s*\n/).map((part) => plainInsightText(part)).find(Boolean) || plainInsightText(body);
}

/** 只有链接的「关联页面」不单独显示，线索已经画成了按钮；链接旁边还写着话的，当叙述留着。 */
const bareLinkList = (body: string) => plainInsightText(body.replace(pageLink, "")).length <= 30;

export function buildInsightModel(cards: InsightCards, pages: WikiPageSummary[] | undefined): InsightModel {
  const index = new Map((pages || []).map((page) => [page.id, page] as const));
  const make = (kind: InsightKind, card: StructuredCard, pageId: string): Insight => {
    const page = index.get(pageId);
    const sections: InsightSection[] = card.sections.map((section) => {
      const role = classifySection(section.heading);
      return { heading: section.heading, body: section.body, role: role === "links" && !bareLinkList(section.body) ? "narrative" : role };
    });
    const lead = sections.find((section) => section.role === "verdict");
    return {
      id: card.id, pageId, kind, title: card.title,
      updatedAt: isoDate(card.updatedAt) ?? localDay(page?.modifiedAt),
      sections, lead,
      // 没有结论小节时退到第一节的第一段：摘录把各节标题粘在正文前面，放大了不好读。
      verdict: (lead && firstParagraph(lead.body)) || firstParagraph(sections[0]?.body ?? "") || card.excerpt,
      links: { line: [], cycle: [], system: [], model: [] } as Record<InsightKind, string[]>,
      sources: [] as InsightSource[],
      evidenceSources: [] as InsightSource[],
    };
  };
  const made: Insight[] = [
    ...cards.line.map((card) => make("line", card, card.id)),
    ...cards.cycle.map((card) => make("cycle", card, card.id)),
    ...cards.system.map((card) => make("system", card, card.id)),
    ...cards.model.map((card) => make("model", card, card.pageId)),
  ];

  // 链接从各节正文的 [文字](/page/地址) 里取。目标是不是判断，按页面地址对得上才算，不按目录名猜。
  const onPage = new Map<string, Insight[]>();
  for (const insight of made) onPage.set(insight.pageId, [...onPage.get(insight.pageId) ?? [], insight]);
  const linkedTo = new Map<string, Set<string>>();
  for (const insight of made) {
    const seen = new Set<string>();
    const citedAsEvidence = new Set<string>();
    for (const section of insight.sections) {
      for (const [, label, href] of section.body.matchAll(pageLink)) {
        const pageId = pageIdFromHref(href!);
        if (pageId === insight.pageId) continue;
        // 旧库的模型共用一页：链到这一页，就是链到页上的每一个。
        const targets = onPage.get(pageId);
        if (targets) {
          if (seen.has(pageId)) continue;
          seen.add(pageId);
          for (const target of targets) {
            insight.links[target.kind].push(target.id);
            if (!linkedTo.has(target.id)) linkedTo.set(target.id, new Set());
            linkedTo.get(target.id)!.add(insight.id);
          }
          continue;
        }
        if (section.role === "evidence") citedAsEvidence.add(pageId);
        if (seen.has(pageId)) continue;
        seen.add(pageId);
        const when = [label!, pageId].map((text) => text.match(writtenDate)?.[0]).find(Boolean) ?? "";
        insight.sources.push({ id: pageId, label: label || pageId.split("/").at(-1) || pageId, date: isoDate(when) ?? "", when });
      }
    }
    insight.evidenceSources = insight.sources.filter((source) => citedAsEvidence.has(source.id));
  }

  for (const insight of made) {
    // 判断页的属性里常常只写更新日期，没写起止。写了起点就用它，终点没写就接记录里最晚的日子；
    // 连起点都没写，两头都取它引到的记录里最早和最晚的日子。
    const page = index.get(insight.pageId);
    const own = [isoDate(page?.start), isoDate(page?.end)];
    const dated = insight.sources.map((source) => source.date).filter(Boolean).sort();
    [insight.start, insight.end] = own[0] ? [own[0], own[1] ?? dated.at(-1) ?? own[0]] : [dated[0], dated.at(-1)];
  }

  const byTitle = (a: Insight, b: Insight) => a.title.localeCompare(b.title, "zh");
  // 主线按人生发生的先后排：证据最早的那条在最前面，排不出先后的留在最后。
  const byStart = (a: Insight, b: Insight) => {
    const [from, to] = [yearOf(a.start), yearOf(b.start)];
    return from === null && to === null ? byTitle(a, b) : from === null ? 1 : to === null ? -1 : from - to || byTitle(a, b);
  };
  // 旧库的模型共用一页，更新时间相同，标题又是「一、二、三」的序号：同一页上的保持页面里的先后，不按标题重排。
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
  // 线索挂在哪条主线下。先看主线直接链到的；没有的，顺着判断之间的链接找；还没有的，
  // 看它们引到的记录和哪条主线（或已经挂好的线索）是同一份——同一份记录牵出的判断，挂在同一条来路上。
  const clueList = ATTACHED_KINDS.flatMap((kind) => ofKind[kind]);
  const hostOf = new Map<string, string>();
  for (const line of lines) {
    for (const kind of ATTACHED_KINDS) {
      for (const id of line.links[kind]) {
        if (byId.has(id) && !hostOf.has(id)) hostOf.set(id, line.id);
      }
    }
  }
  const adjacency = new Map<string, string[]>();
  const connect = (from: string, to: string) => {
    if (from === to) return;
    const list = adjacency.get(from) ?? [];
    if (!list.includes(to)) list.push(to);
    adjacency.set(from, list);
  };
  for (const insight of all) {
    for (const kind of INSIGHT_KINDS) {
      for (const target of insight.links[kind]) {
        if (!byId.has(target)) continue;
        connect(insight.id, target);
        connect(target, insight.id);
      }
    }
  }
  for (const clue of clueList) {
    if (hostOf.has(clue.id)) continue;
    const queue = [...(adjacency.get(clue.id) ?? [])];
    const seen = new Set<string>([clue.id]);
    for (let at = 0; at < queue.length; at += 1) {
      const next = queue[at]!;
      if (seen.has(next)) continue;
      seen.add(next);
      const target = byId.get(next);
      if (!target) continue;
      if (target.kind === "line") { hostOf.set(clue.id, target.id); break; }
      const host = hostOf.get(next);
      if (host) { hostOf.set(clue.id, host); break; }
      queue.push(...(adjacency.get(next) ?? []));
    }
  }
  const sourcesOf = new Map(all.map((insight) => [insight.id, new Set(insight.sources.map((source) => source.id))]));
  for (const clue of clueList) {
    if (hostOf.has(clue.id)) continue;
    const clueSources = sourcesOf.get(clue.id)!;
    if (!clueSources.size) continue;
    let best: { lineId: string; score: number } | undefined;
    for (const line of lines) {
      const lineSources = sourcesOf.get(line.id)!;
      let score = 0;
      for (const source of clueSources) if (lineSources.has(source)) score += 3;
      for (const hosted of clueList) {
        if (hostOf.get(hosted.id) !== line.id) continue;
        const hostedSources = sourcesOf.get(hosted.id)!;
        for (const source of clueSources) {
          if (hostedSources.has(source)) { score += 1; break; }
        }
      }
      if (score > 0 && (!best || score > best.score)) best = { lineId: line.id, score };
    }
    if (best) hostOf.set(clue.id, best.lineId);
  }
  const attached = new Set(hostOf.keys());
  const lineClues = new Map(lines.map((line) => [line.id, clueList.filter((clue) => hostOf.get(clue.id) === line.id)]));
  const leftover = clueList.filter((insight) => !attached.has(insight.id));
  const dated = all.filter((insight) => yearOf(insight.start) !== null && yearOf(insight.end) !== null);
  const span = dated.length
    ? { from: Math.min(...dated.map((insight) => yearOf(insight.start)!)), to: Math.max(...dated.map((insight) => yearOf(insight.end)!)) + 1 / 12 }
    : { from: 0, to: 0 };
  return { all, byId, ofKind, lines, attached, lineClues, hostOf, leftover, linkedTo, span };
}

/** 一段话有多长：汉字、日文假名、韩文和全角标点算 1，空格不算，其他字符算 0.3。英文说同一件事要多出两三倍的字符，按字符数定的额度对它就太紧。 */
function textWeight(text: string): number {
  let total = 0;
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    total += (code >= 0x3000 && code <= 0x30ff) || (code >= 0x3400 && code <= 0x9fff) || (code >= 0xac00 && code <= 0xd7af) || (code >= 0xf900 && code <= 0xffef) ? 1 : code > 32 ? 0.3 : 0;
  }
  return total;
}

function clip(text: string, max: number): string {
  // 退到最近的一个停顿处再截，别把一个词切成两半。
  const pauses: number[] = [];
  let used = 0;
  let at = 0;
  for (; at < text.length; at += 1) {
    used += textWeight(text[at]!);
    if (used > max) break;
    if ("，,、→ ".includes(text[at]!)) pauses.push(at);
  }
  if (at >= text.length) return text;
  const stop = pauses.at(-1) ?? -1;
  return (stop >= 8 ? text.slice(0, stop).replace(/[\s→]+$/, "") : text.slice(0, at)) + "…";
}

/** 第一句到哪儿为止：句末标点，连同紧跟它的引号和括号。找不到返回 -1。 */
function firstSentenceEnd(text: string): number {
  const match = /[。；;]["'”’）)]*|[.!?]["'”’）)]*(?=\s|$)/.exec(text);
  return match ? match.index + match[0].length : -1;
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
  // 取到第一句的句末，句号去掉，引号留着。
  const end = firstSentenceEnd(text);
  return clip(end > 6 ? text.slice(0, end).replace(/[。.；;]$/, "") : text.replace(/[。.；;：:]\s*$/, ""), max);
}

const kindNames: Record<InsightKind, string> = { line: "个人主线", cycle: "反复循环", system: "现实系统", model: "思维模型" };
const kindQuestions: Record<InsightKind, string> = { line: "哪条长期故事正在被澄清", cycle: "什么在反复，在哪里能中断", system: "现实现在怎样运转", model: "用什么判断" };

export function kindName(kind: InsightKind): string {
  return kindNames[kind]!;
}
export function kindQuestion(kind: InsightKind): string {
  return kindQuestions[kind]!;
}

export function spanPosition(date: string | undefined, span: { from: number; to: number }): number {
  const year = yearOf(date);
  if (year === null || span.to <= span.from) return 0;
  return Math.max(0, Math.min(1, (year - span.from) / (span.to - span.from)));
}

export type MarkSegment = { text: string; mark?: boolean };

/** 把正文里的 **重点** 拆成普通文字和要标出的片段；其余 Markdown 记号在这里不显示。 */
export function markSegments(text: string): MarkSegment[] {
  const segments: MarkSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(/\*\*([^*]+)\*\*/g)) {
    const at = match.index ?? 0;
    if (at > last) segments.push({ text: text.slice(last, at) });
    segments.push({ text: match[1]!, mark: true });
    last = at + match[0].length;
  }
  if (last < text.length) segments.push({ text: text.slice(last) });
  return segments.length ? segments : text ? [{ text }] : [];
}

function plainKeepingBold(value: string): string {
  const mark = "\u0000";
  const tagged = value.replace(/\*\*([^*\n]+)\*\*/g, (_match, inner: string) => `${mark}${inner}${mark}`);
  return plainInsightText(tagged).replace(/\u0000([^\u0000]*)\u0000/g, (_match, inner: string) => `**${inner}**`).trim();
}

function paragraphs(body: string): string[] {
  return body.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
}

const relationLine = /^\s*(?:关联|相关|Related(?:\s+pages)?)\s*[:：]/i;

/** 页面末尾用「关联：…」一行挂链接时，这些链接已经变成线索或依据，正文里不再重复显示这一行。 */
function withoutRelations(body: string): string {
  return paragraphs(body).filter((part) => !relationLine.test(part)).join("\n\n");
}

const hasPageLink = /\]\(\/page\//;

function sentenceParts(text: string): string[] {
  const parts: string[] = [];
  const pattern = /[^。！？.!?\n]+(?:[。！？]+[”’"'）】)]*|[.!?]+[”’"'）】)]*(?=\s|$)|$)/g;
  for (const match of text.matchAll(pattern)) {
    const part = match[0].trim();
    if (part) parts.push(part);
  }
  return parts.length ? parts : text.trim() ? [text.trim()] : [];
}

/** 没有「##」小节的页面补成一整段时，按空行拆开：最后一段有字的当结论，前面的是来路，其余放更多细节。 */
function filledShape(insight: Insight): { take: string; journey: string[]; rest: string[]; others: string[] } | undefined {
  if (insight.sections.length !== 1) return undefined;
  const [section] = insight.sections;
  if (!section || section.heading || !section.body.trim()) return undefined;
  const items = paragraphs(section.body).map((block, index) => ({ block, index, links: hasPageLink.test(block) }));
  if (!items.length) return undefined;
  const takeItem = [...items].reverse().find((item) => !item.links) ?? items.at(-1)!;
  const journeyItems = items.filter((item) => item !== takeItem && !item.links && item.index < takeItem.index);
  const journeySet = new Set(journeyItems);
  const rest = items.filter((item) => item !== takeItem && !journeySet.has(item)).map((item) => item.block);
  const others = items.filter((item) => item !== takeItem).map((item) => item.block);
  return { take: takeItem.block, journey: journeyItems.map((item) => item.block), rest, others };
}

/** 主线卡上那句结论：核心判断的第一段，保留作者写的 **重点**。 */
export function insightTake(insight: Insight): string {
  const filled = filledShape(insight);
  if (filled) return plainKeepingBold(withoutRelations(filled.take)).replace(/[：:]\s*$/, "");
  const lead = insight.lead ?? insight.sections[0];
  const block = lead ? paragraphs(withoutRelations(lead.body))[0] : undefined;
  // 第一段只写到冒号、下面才是列表时，卡片上收起的那一句不把冒号一起留着。
  return plainKeepingBold(block || insight.verdict || "").replace(/[：:]\s*$/, "");
}

/** 线索卡上的那一句：循环把箭头连起来的流程句留在流程条里，这里取后面说明模式的那一段。 */
export function insightSummary(insight: Insight): string {
  const filled = filledShape(insight);
  const lead = insight.lead ?? insight.sections[0];
  const block = filled ? withoutRelations(filled.take) : lead ? paragraphs(withoutRelations(lead.body))[0] ?? "" : "";
  const text = plainInsightText(block || insight.verdict || "");
  if (!text || insight.kind !== "cycle") return text;
  const sentences = sentenceParts(text);
  const rest = sentences.filter((sentence) => !sentence.includes("→") && !sentence.includes("->"));
  return (rest.length ? rest : sentences).join("");
}

/** 循环里用箭头写成一条链的那一步一行；没有写出链的循环不硬拆。 */
export function insightFlow(insight: Insight): string[] {
  if (insight.kind !== "cycle") return [];
  for (const section of insight.sections) {
    const first = section.body.split("\n").find((line) => line.trim() && !/^\s*(?:[-*+]|\d+[.)]\s|[#|])/.test(line));
    const lead = plainInsightText(first ?? "");
    if (!lead.includes("→")) continue;
    const end = firstSentenceEnd(lead);
    const steps = (end < 0 ? lead : lead.slice(0, end)).split("→").map((step) => step.trim()).filter(Boolean);
    if (steps.length >= 2) return steps.map((step, index) => index === steps.length - 1 ? step.replace(/[。.；;：:]$/, "") : step);
  }
  return [];
}

export type InsightRule = { heading: string; body: string };

function ruleRank(heading: string): number {
  if (/(?:操作|行动|核心)规则|做法|怎么做|中断|修正|实践/i.test(heading)) return 0;
  if (/下一步|可执行|提醒|要求|禁止/i.test(heading)) return 1;
  if (/标准|验收|清单|原则|模板|任务|版本|追责/i.test(heading)) return 2;
  return 3;
}

function ruleSectionOf(insight: Insight): InsightSection | undefined {
  const usable = (section: InsightSection) => withoutRelations(section.body).trim().length > 0;
  const actions = insight.sections
    .filter((section) => section.role === "action" && usable(section))
    .map((section, order) => ({ section, order, rank: ruleRank(section.heading) }))
    .sort((a, b) => a.rank - b.rank || a.order - b.order);
  if (actions[0]) return actions[0].section;
  return insight.sections.find((section) => (section.role === "structure" || section.role === "narrative")
    && /边界|版本|追责|标准|原则|模板|提醒|清单/.test(section.heading)
    && !/反例|counterexample/i.test(section.heading) && usable(section));
}

/** 「现在的做法」/「在哪里打断」/「操作规则」/「行动规则」：取这条判断最像行动指引的那一小节。 */
export function insightRule(insight: Insight): InsightRule | undefined {
  const section = ruleSectionOf(insight);
  if (!section) return undefined;
  const body = withoutRelations(section.body).trim();
  return body ? { heading: section.heading, body } : undefined;
}

/** 主线自己没有写做法时，退到它牵着的线索里最先给出的做法。 */
export function insightLineRule(insight: Insight, clues: Insight[]): InsightRule | undefined {
  const own = insightRule(insight);
  if (own) return own;
  for (const clue of clues) {
    const rule = insightRule(clue);
    if (rule) return rule;
  }
  return undefined;
}

export function ruleLabel(kind: Exclude<InsightKind, "line">): string {
  return tr(kind === "cycle" ? "在这里打断" : kind === "system" ? "操作规则" : "行动规则");
}

function splitTableRow(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, "|").trim());
}

function tableRows(body: string): Array<{ label: string; text: string }> | undefined {
  const lines = body.split("\n").map((line) => line.trim()).filter((line) => line.startsWith("|"));
  if (lines.length < 3) return undefined;
  const header = splitTableRow(lines[0]!);
  if (header.length < 2 || !/^[|\s:-]+$/.test(lines[1]!)) return undefined;
  const rows = lines.slice(2).map(splitTableRow).filter((cells) => cells.some(Boolean));
  if (rows.length < 2) return undefined;
  return rows.map((cells) => {
    const label = plainInsightText(cells[0] ?? "");
    const text = cells.slice(1).map((cell, at) => {
      const value = plainInsightText(cell);
      if (!value) return "";
      const column = plainInsightText(header[at + 1] ?? "");
      return column ? `${column}：${value}` : value;
    }).filter(Boolean).join("；");
    return { label: label || "", text: text || label };
  }).filter((row) => row.label || row.text);
}

export type InsightStage = { label: string; text: string };

/** 主线下面的「它是怎么走过来的」：叙述与结构小节各成一步；成表的演化按行展开。 */
export function insightStages(insight: Insight): InsightStage[] {
  const filled = filledShape(insight);
  if (filled) {
    return filled.journey.map((block, index) => ({
      label: filled.journey.length > 1 ? String(index + 1).padStart(2, "0") : tr("来路"),
      text: plainInsightText(block),
    }));
  }
  const rule = ruleSectionOf(insight);
  const stages: InsightStage[] = [];
  for (const section of insight.sections) {
    if (section === insight.lead || section === rule) continue;
    if (section.role === "links" || section.role === "evidence" || section.role === "action" || section.role === "verdict") continue;
    const body = withoutRelations(section.body).trim();
    if (!body) continue;
    const rows = tableRows(body);
    if (rows) {
      for (const row of rows) stages.push({ label: row.label, text: row.text });
      continue;
    }
    const text = firstPoint(body, 90) || plainInsightText(body);
    if (text) stages.push({ label: section.heading, text });
  }
  return stages;
}

export type InsightDetail = { heading: string; body: string };

/** 主线卡里默认收起的「更多细节」：正文里没有在阶段、做法和依据里显示的完整小节。 */
export function insightLineDetails(insight: Insight): InsightDetail[] {
  const filled = filledShape(insight);
  if (filled) return filled.rest.length ? [{ heading: "", body: filled.rest.join("\n\n") }] : [];
  const rule = ruleSectionOf(insight);
  const details: InsightDetail[] = [];
  for (const section of insight.sections) {
    if (section === rule || section.role === "links") continue;
    const body = withoutRelations(section.body).trim();
    if (!body) continue;
    if (section.role === "evidence") {
      if (!bareLinkList(body)) details.push({ heading: section.heading, body });
      continue;
    }
    if (section === insight.lead) {
      const rest = paragraphs(body).slice(1).join("\n\n").trim();
      if (rest) details.push({ heading: section.heading, body: rest });
      continue;
    }
    if (section.role === "action" || section.role === "verdict") {
      details.push({ heading: section.heading, body });
      continue;
    }
    if (!tableRows(body)) details.push({ heading: section.heading, body });
  }
  return details;
}

/** 线索卡里默认收起的「更多细节」：除了一句结论和做法之外的完整小节。 */
export function insightClueDetails(insight: Insight): InsightDetail[] {
  const filled = filledShape(insight);
  if (filled) return filled.others.length ? [{ heading: "", body: filled.others.join("\n\n") }] : [];
  const rule = ruleSectionOf(insight);
  const summary = insight.lead ?? insight.sections[0];
  const details: InsightDetail[] = [];
  for (const section of insight.sections) {
    if (section === rule || section.role === "links") continue;
    const body = withoutRelations(section.body).trim();
    if (!body) continue;
    if (section === summary) {
      const rest = paragraphs(body).slice(1).join("\n\n").trim();
      if (rest) details.push({ heading: section.heading, body: rest });
      continue;
    }
    details.push({ heading: section.heading, body });
  }
  return details;
}

/** 主线卡「依据」里的条目：优先证据小节引到的页面，没有证据小节时用全部非判断页面。 */
export function insightEvidence(insight: Insight): InsightSource[] {
  return insight.evidenceSources.length ? insight.evidenceSources : insight.sources;
}

export type InsightQuoteParts = { take: string; stages: Array<{ label: string; text: string }>; rule?: { label: string; text: string; pageId: string } };

/** 卡片上读得到的几块（结论、来龙去脉、做法），给「聊聊」带上。文字取小节原文，改写的原文才和页面对得上；主线自己没有做法时，退到它牵着的线索里的第一条做法。 */
export function insightQuoteParts(insight: Insight, clues: Insight[] = []): InsightQuoteParts {
  const take = plainInsightText(insightTake(insight));
  const filled = filledShape(insight);
  const stages: Array<{ label: string; text: string }> = [];
  if (filled) {
    filled.journey.forEach((block, index) => {
      const text = plainInsightText(block);
      if (text) stages.push({ label: filled.journey.length > 1 ? String(index + 1).padStart(2, "0") : tr("来路"), text });
    });
  } else {
    const ownRule = ruleSectionOf(insight);
    for (const section of insight.sections) {
      if (section === insight.lead || section === ownRule) continue;
      if (section.role === "links" || section.role === "evidence" || section.role === "action" || section.role === "verdict") continue;
      const text = plainInsightText(withoutRelations(section.body).trim());
      if (text) stages.push({ label: section.heading || tr("来路"), text });
    }
  }
  const ruleLabelFor = (kind: InsightKind) => kind === "line" ? tr("现在的做法") : ruleLabel(kind);
  const own = insightRule(insight);
  const fallback = own ? undefined : clues.map((clue) => ({ clue, rule: insightRule(clue) })).find((item) => item.rule);
  // 主线卡上的做法框始终叫「现在的做法」；取自线索时也照主线的叫法。
  const rule = own ? { label: ruleLabelFor(insight.kind), text: plainInsightText(own.body), pageId: insight.pageId }
    : fallback?.rule ? { label: ruleLabelFor(insight.kind), text: plainInsightText(fallback.rule.body), pageId: fallback.clue.pageId }
      : undefined;
  return { take, stages, ...(rule?.text ? { rule } : {}) };
}

/** 页面在链接旁边写的一句话，当作依据条目的说明。 */
export function sourceNote(insight: Insight, source: InsightSource): string {
  for (const section of insight.sections) {
    for (const match of section.body.matchAll(pageLink)) {
      if (pageIdFromHref(match[2]!) !== source.id) continue;
      const after = section.body.slice((match.index ?? 0) + match[0].length);
      const sentence = after.split(/[。；;！？!?\n]/)[0]!.trim();
      if (!sentence || /^(?:和|与|及|·|、|，|,|\/)/.test(sentence)) continue;
      const note = plainInsightText(sentence).replace(/^[：:，,、\s]+/, "").replace(/[。.；;：:]$/, "").trim();
      if (note) return note;
    }
  }
  return "";
}

/** 线索卡「接着往里读」：它链到的其他线索，排除自己和这一条路径上的祖先，免得绕回原地。 */
export function nestedInsights(insight: Insight, model: InsightModel, ancestors: ReadonlySet<string>): Insight[] {
  const seen = new Set<string>([insight.id, ...ancestors]);
  const found: Insight[] = [];
  for (const kind of ATTACHED_KINDS) {
    for (const id of insight.links[kind]) {
      if (seen.has(id)) continue;
      const target = model.byId.get(id);
      if (!target || target.kind === "line") continue;
      seen.add(id);
      found.push(target);
    }
  }
  return found;
}

/** 知识库总入口页里的「当前最高判断」第一段，没有就返回空串。 */
export function overviewGist(markdown: string | undefined): string {
  if (!markdown) return "";
  const lines = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "").split(/\r?\n/);
  const body: string[] = [];
  let inside = false;
  for (const line of lines) {
    const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (heading) {
      if (inside) break;
      if (heading[1]!.length === 2 && /当前最高判断|最高判断|一句话结论|Current highest judgment|Highest judgment/i.test(heading[2]!)) inside = true;
      continue;
    }
    if (inside) body.push(line);
  }
  const text = paragraphs(body.join("\n").trim())[0];
  return text ? plainKeepingBold(text) : "";
}

/** 没有总入口判断时，用主线标题连成页面顶部的那一句归纳。 */
export function fallbackGist(lines: Insight[]): string {
  const titles = lines.map((line) => `**${line.title}**`);
  if (titles.length === 0) return "";
  if (titles.length === 1) return tr("这条主线是：${title}。", { title: titles[0]! });
  return tr("这 ${count} 条主线连成一条路：${titles}。", { count: titles.length, titles: titles.join(tr("、")) });
}

export function insightGist(markdown: string | undefined, lines: Insight[]): string {
  return overviewGist(markdown) || fallbackGist(lines);
}
