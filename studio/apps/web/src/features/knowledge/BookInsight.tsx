import { useMemo, useState, type ReactNode } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import type { LifeMapView, SectionedPageView, StructuredCard, WikiPageSummary } from "@the-way-here/shared";
import { BookPage, PagerMore } from "../../shared/book/BookPage";
import { ChapterCatalog, type CatalogEntry, type CatalogGroup } from "../../shared/book/ChapterCatalog";
import { SheetHead } from "../../shared/book/Sheet";
import { pagerFromEnd, useColumnPager } from "../../shared/book/paging";
import { useBookTurn } from "../../shared/book/turn";
import { useApi } from "../../shared/use-api";
import { useDemoLabels, useI18n } from "../../shared/i18n";
import { PageAgentContext } from "../desktop/InspectorContext";
import type { AgentContext } from "../collaboration/model";
import { cycleRows, cycleSegments, insightCardDetail, insightExcerpt, presentedCard, presentedModel } from "../../features/overview/insights-model";
import { resolveThinkingModels } from "./thinking-models";
import { BookPageReader } from "./BookPageReader";
import { TagSummary } from "./TagSummary";

type InsightKind = "line" | "loop" | "sys" | "model";

const KINDS: Array<{ id: InsightKind; name: string; source: string }> = [
  { id: "line", name: "个人主线", source: "/api/views/cards/personal-lines" },
  { id: "loop", name: "反复循环", source: "/api/views/cards/cycles" },
  { id: "sys", name: "现实系统", source: "/api/views/cards/systems" },
  { id: "model", name: "思维模型", source: "/api/views/cards/mental-models" },
];

function cardLinks(card: StructuredCard): Array<{ id: string; label: string }> {
  const seen = new Set<string>();
  const links: Array<{ id: string; label: string }> = [];
  for (const section of card.sections) {
    for (const match of section.body.matchAll(/\[([^\]]+)\]\(\/page\/([^)]+)\)/g)) {
      const target = match[2];
      const label = match[1];
      if (!target || !label) continue;
      try {
        const id = decodeURIComponent(target.replace(/%20/g, " "));
        if (seen.has(id)) continue;
        seen.add(id);
        links.push({ id, label });
      } catch { /* 链接地址不规范时忽略这一条。 */ }
    }
  }
  return links;
}

function inline(text: string, open: (id: string) => void): ReactNode {
  const nodes: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(/\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|`([^`]+)`/g)) {
    const at = match.index;
    if (at > last) nodes.push(text.slice(last, at));
    if (match[1]) {
      const href = match[2]!;
      let id = "";
      if (href.startsWith("/page/")) { try { id = decodeURIComponent(href.slice("/page/".length)); } catch { id = ""; } }
      nodes.push(id
        ? <button key={at} type="button" className="lk" onClick={() => open(id)}>{match[1]}</button>
        : <a key={at} href={href} target="_blank" rel="noreferrer">{match[1]}</a>);
    } else if (match[3]) nodes.push(<strong key={at}>{match[3]}</strong>);
    else nodes.push(<code key={at}>{match[4]}</code>);
    last = at + match[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

/**
 * 页面上摆出来的主题标签。wiki/ 开头的是归类标记，分类名已经写在标题上面；来源/、类型/ 开头的是页面的来历和种类；
 * 「分类/本页标题」只是这一页自己的归类。这三种都不是主题，不占格子。
 */
export function shownTags(tags: string[], title = ""): string[] {
  return tags.filter((tag) => !/^(wiki|来源|类型)\//.test(tag) && tag.slice(tag.lastIndexOf("/") + 1) !== title);
}

/** 旧地址并进这一页：/cards/… 与 /mental-models 仍然可达，只是换到对应分类。 */
export function InsightRedirect({ kind, param = "item" }: { kind: InsightKind; param?: string }) {
  const [params] = useSearchParams();
  const carried = params.get(param) || params.get("item") || "";
  const search = new URLSearchParams({ it: kind });
  if (carried) search.set("item", carried);
  return <Navigate replace to={`/insights?${search}`} />;
}

/**
 * 理解自己有两页。/insights 是这一节的目录，按个人主线、反复循环、现实系统、思维模型分组；
 * /insights?item=… 是其中一条，一整页纸。点目录里的一条翻过去，纸上的「‹ 理解自己」翻回目录。
 */
export function BookInsight({ revision }: { revision: number }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const navigate = useNavigate();
  const turn = useBookTurn();
  const [params, setParams] = useSearchParams();
  const [reading, setReading] = useState("");
  const lines = useApi<StructuredCard[]>(KINDS[0]!.source, revision);
  const cycles = useApi<StructuredCard[]>(KINDS[1]!.source, revision);
  const systems = useApi<StructuredCard[]>(KINDS[2]!.source, revision);
  const modelCards = useApi<StructuredCard[]>(KINDS[3]!.source, revision);
  const legacyModels = useApi<SectionedPageView>("/api/views/mental-models", revision);
  const { data: pages } = useApi<WikiPageSummary[]>("/api/pages?sources=false", revision);
  const lifeMap = useApi<LifeMapView>("/api/views/life-map", revision);

  const present = (card: StructuredCard) => presentedCard(card, demo);
  const byKind: Record<InsightKind, StructuredCard[] | undefined> = {
    line: lines.data?.map(present),
    loop: cycles.data?.map(present),
    sys: systems.data?.map(present),
    model: resolveThinkingModels(modelCards.data, legacyModels.data).map((model) => presentedModel(model, modelCards.data, demo)),
  };
  const stageIds = useMemo(() => new Set((lifeMap.data?.stages || []).map((stage) => stage.page.id)), [lifeMap.data]);
  const title = (card: StructuredCard) => demo.heading(card.id, card.excerpt) || demo.title(card.title);
  const tagsOf = (card?: StructuredCard) => shownTags(pages?.find((page) => page.id === card?.id)?.tags || [], card?.title);
  const kinds = Object.fromEntries(KINDS.map((kind) => [kind.id, kind])) as Record<InsightKind, (typeof KINDS)[number]>;

  // 目录上选中的分类：没有就是全部。地址上带 item 的是其中一条，是另一页（纸页）。
  const tab = KINDS.find((kind) => kind.id === params.get("it"))?.id;
  const selectedId = params.get("item");
  const kind = selectedId ? (tab && byKind[tab]?.some((card) => card.id === selectedId) ? tab : KINDS.find((item) => byKind[item.id]?.some((card) => card.id === selectedId))?.id) : undefined;
  const cards = kind ? byKind[kind] ?? [] : [];
  const selected = selectedId ? cards.find((card) => card.id === selectedId) : undefined;
  const position = selected ? cards.indexOf(selected) : -1;
  const [catalogRoot, catalogCols, catalogPager] = useColumnPager(tab ?? "all");
  const [bodyRoot, bodyCols, pager] = useColumnPager(`${kind}:${selected?.id}`);

  const cardPath = (id: string, ofKind: InsightKind) => `/insights?${new URLSearchParams({ it: ofKind, item: id })}`;
  // 往回翻到上一条时落在它的最后一栏，接着往回翻。
  function openCard(id: string, ofKind: InsightKind, direction: 1 | -1 = 1) {
    const state = direction < 0 ? pagerFromEnd : undefined;
    const go = () => navigate(cardPath(id, ofKind), state ? { state } : undefined);
    if (turn) turn(direction > 0 ? "forward" : "backward", go); else go();
  }
  function go(to: string) { if (turn) turn("forward", () => navigate(to)); else navigate(to); }
  function pickTab(next?: InsightKind) { setParams(next ? { it: next } : {}); }

  const failed = [lines, cycles, systems, modelCards, legacyModels].find((source) => source.error);
  const loading = [lines, cycles, systems, modelCards].some((source) => source.loading && !source.data);
  const total = KINDS.reduce((sum, item) => sum + (byKind[item.id]?.length ?? 0), 0);
  // 目录每行下面的一句：循环写箭头连起来的流程，其余从下定义的那一小节起。读的是小节正文，演示库换成种子文档的英文。
  const noteOf = (card: StructuredCard, ofKind: InsightKind) => insightExcerpt(ofKind === "loop"
    ? cycleSegments(card).join(" → ")
    : insightCardDetail(card, ofKind === "line" ? ["核心判断", "Core judgment"] : ofKind === "sys" ? ["定义", "definition"] : ["模型定义", "Model definition"]), 80);
  const entryOf = (card: StructuredCard, ofKind: InsightKind): CatalogEntry => {
    const tags = tagsOf(card);
    return {
      key: card.id, label: title(card), to: cardPath(card.id, ofKind), pick: () => openCard(card.id, ofKind),
      meta: tags.length ? tags.slice(0, 3).map((tag) => demo.tag(tag)).join(" · ") : card.updatedAt?.slice(0, 10),
      note: noteOf(card, ofKind) || undefined,
    };
  };
  const groups: CatalogGroup[] = KINDS.filter((item) => !tab || item.id === tab).map((item): CatalogGroup => ({
    key: item.id, heading: t(item.name), note: t("${count} 条", { count: byKind[item.id]?.length ?? 0 }), entries: (byKind[item.id] ?? []).map((card) => entryOf(card, item.id)),
  }));
  const empty = failed ? <p className="book-note" role="alert">{t("这一页暂时读不出来，请刷新重试。")}</p>
    : loading ? <p className="book-note" role="status">{t("正在读取…")}</p>
    : <p className="book-note">{t("还没有形成这一类理解。记下几段经历之后，这里会长出来。")}</p>;
  const context = {
    scope: kind ? t("理解自己 · ${kind}", { kind: t(kinds[kind].name) }) : t("理解自己"),
    title: selected ? title(selected) : t("理解自己"),
    pageId: selected?.id,
    summary: selected ? demo.excerpt(selected.id, selected.excerpt) : t("从当前分类出发，结合证据和反例继续核对。"),
    defaultMode: "write",
    suggestions: [
      t("我想补充一段与「${title}」有关的新经历，请更新当前内容及受影响的关联页。", { title: selected ? title(selected) : "" }),
      t("请结合当前内容和原始证据，指出一个可能遗漏的反例或竞争解释。"),
    ],
  } satisfies AgentContext;
  const reader = reading ? <BookPageReader pageId={reading} revision={revision} note={t("从一条理解里牵出的原文")} onClose={() => setReading("")} /> : undefined;

  if (!selected || !kind) return <>
    <BookPage page="insight" title={t("理解自己")} sub={t("共 ${count} 条", { count: total })} pager={catalogPager} overlay={reader}>
      <div className="wr has-fold insight-catalog">
        <div className="fold" role="group" aria-label={t("理解的分类")}>
          <button type="button" className={tab ? "" : "on"} aria-pressed={!tab} onClick={() => pickTab()}>{t("全部")}<small>{total || ""}</small></button>
          {KINDS.map((item) => <button key={item.id} type="button" className={tab === item.id ? "on" : ""} aria-pressed={tab === item.id} onClick={() => pickTab(item.id)}>{t(item.name)}<small>{byKind[item.id]?.length || ""}</small></button>)}
        </div>
        <ChapterCatalog label={t("理解自己")} pager={[catalogRoot, catalogCols, catalogPager]} groups={groups} empty={empty} />
      </div>
    </BookPage>
    <PageAgentContext context={context} />
  </>;

  const links = cardLinks(selected);
  const tags = tagsOf(selected);
  const updated = selected.updatedAt?.slice(0, 10);
  const back = { label: t("理解自己"), to: tab ? `/insights?it=${tab}` : "/insights" };
  return <>
    <BookPage page="icard" pager={pager} overlay={reader} back={back}
      neighbors={{ previous: position > 0 ? () => openCard(cards[position - 1]!.id, kind, -1) : undefined, next: position >= 0 && position < cards.length - 1 ? () => openCard(cards[position + 1]!.id, kind) : undefined }}
      tools={<>
        <button type="button" disabled={position <= 0} onClick={() => openCard(cards[position - 1]!.id, kind, -1)}>‹ {t("上一条")}</button>
        <span>{position >= 0 ? `${position + 1} / ${cards.length}` : ""}</span>
        <button type="button" disabled={position < 0 || position >= cards.length - 1} onClick={() => openCard(cards[position + 1]!.id, kind)}>{t("下一条")} ›</button>
      </>}>
      <div className="wr sheet insight-sheet">
        <div className="sheet-main">
          <SheetHead meta={<>{t(kinds[kind].name)}{updated ? ` · ${updated}` : ""}</>} title={title(selected)} />
          <div className="pgs" ref={bodyRoot}><div className="cols sh" ref={bodyCols}>
            {kind === "loop" ? <>
              <div className="cyc">{cycleSegments(selected).flatMap((part, index) => index ? [<i key={`a${index}`}>→</i>, <span key={`p${index}`} className="p">{part}</span>] : [<span key={`p${index}`} className="p">{part}</span>])}<i>↺</i><em>{t("又回到开头")}</em></div>
              {cycleRows(selected).slice(0, 3).map(([label, text]) => <div key={label} className="kv"><i>{t(label)}</i><span>{inline(text, setReading)}</span></div>)}
              <div className="brk">✎ {t("有效中断")}<small>{inline(cycleRows(selected)[3]![1], setReading)}</small></div>
            </> : null}
            {kind === "model" ? selected.sections.map((section) => <div key={section.heading} className="kv"><i>{demo.sectionHeading(section.heading)}</i><span>{inline(section.body, setReading)}</span></div>) : null}
            {kind === "line" || kind === "sys" ? selected.sections.map((section) => <div key={section.heading} className="sec"><div className="pencil-note">{demo.sectionHeading(section.heading)}</div><p>{inline(section.body, setReading)}</p></div>) : null}
            {kind === "line" && !selected.sections.length ? <p>{insightExcerpt(insightCardDetail(selected), 240)}</p> : null}
          </div></div>
          <PagerMore pager={pager} />
        </div>
        <aside className="marg" aria-label={t("这一条理解的来历")}>
          {tags.length ? <>
            <div className="pencil-note">{t("标签")}</div>
            <TagSummary tags={tags} limit={6} />
          </> : null}
          {links.length ? <>
            <div className="pencil-note">{t("牵出的线索")}</div>
            <div className="stc">{links.map((link) => stageIds.has(link.id)
              ? <button key={link.id} type="button" className="chip" onClick={() => go(`/timeline?stage=${encodeURIComponent(link.id)}`)}>{t("阶段 · ${name}", { name: link.label })}</button>
              : <button key={link.id} type="button" className="chip" onClick={() => setReading(link.id)}>{t("原文 · ${name}", { name: link.label })}</button>)}</div>
          </> : null}
        </aside>
      </div>
    </BookPage>
    <PageAgentContext context={context} />
  </>;
}
