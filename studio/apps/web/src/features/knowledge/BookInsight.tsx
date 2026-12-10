import { useMemo, useState, type ReactNode } from "react";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import type { LifeMapView, SectionedPageView, StructuredCard, WikiPageSummary } from "@the-way-here/shared";
import { BookPage, PagerMore } from "../../shared/book/BookPage";
import { pagerFromEnd, pagerStart, useColumnPager } from "../../shared/book/paging";
import { useBookTurn } from "../../shared/book/turn";
import { useApi } from "../../shared/use-api";
import { useDemoLabels, useI18n } from "../../shared/i18n";
import { PageAgentContext } from "../desktop/InspectorContext";
import { insightCardDetail, insightExcerpt, insightSectionText } from "../../features/overview/insights-model";
import { resolveThinkingModels } from "./thinking-models";
import { BookPageReader } from "./BookPageReader";

type InsightKind = "line" | "loop" | "sys" | "model";

const KINDS: Array<{ id: InsightKind; name: string; source: string }> = [
  { id: "line", name: "个人主线", source: "/api/views/cards/personal-lines" },
  { id: "loop", name: "反复循环", source: "/api/views/cards/cycles" },
  { id: "sys", name: "现实系统", source: "/api/views/cards/systems" },
  { id: "model", name: "思维模型", source: "/api/views/cards/mental-models" },
];

const UNSOLVED = "还没有从记录里整理出这一段。";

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

/** 页面上的标签：wiki/开头的是归类标记，分类名已经写在标题上面，不重复占一格；来源/、类型/开头的是页面的来历和种类，不是主题。 */
export function shownTags(tags: string[]): string[] {
  return tags.filter((tag) => !/^(wiki|来源|类型)\//.test(tag));
}

/** 旧地址并进这一页：/cards/… 与 /mental-models 仍然可达，只是换到对应分类。 */
export function InsightRedirect({ kind, param = "item" }: { kind: InsightKind; param?: string }) {
  const [params] = useSearchParams();
  const carried = params.get(param) || params.get("item") || "";
  const search = new URLSearchParams({ it: kind });
  if (carried) search.set("item", carried);
  return <Navigate replace to={`/insights?${search}`} />;
}

function cycleFlowParts(cycle: StructuredCard): string[] {
  const body = insightSectionText(cycle, "循环");
  const parts = body.split("→").map((part) => part.trim()).filter(Boolean);
  return parts.map((part, index) => index === parts.length - 1 ? (part.split("。")[0]?.trim() || part) : part);
}

export function BookInsight({ revision }: { revision: number }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const navigate = useNavigate();
  const turn = useBookTurn();
  const [params, setParams] = useSearchParams();
  const it = (KINDS.find((kind) => kind.id === params.get("it"))?.id ?? "line") as InsightKind;
  const [query, setQuery] = useState("");
  const [full, setFull] = useState(false);
  const [reading, setReading] = useState("");
  const lines = useApi<StructuredCard[]>(KINDS[0]!.source, revision);
  const cycles = useApi<StructuredCard[]>(KINDS[1]!.source, revision);
  const systems = useApi<StructuredCard[]>(KINDS[2]!.source, revision);
  const modelCards = useApi<StructuredCard[]>(KINDS[3]!.source, revision);
  const legacyModels = useApi<SectionedPageView>("/api/views/mental-models", revision);
  const { data: pages } = useApi<WikiPageSummary[]>("/api/pages?sources=false", revision);
  const lifeMap = useApi<LifeMapView>("/api/views/life-map", revision);

  // 演示库的英文界面用种子文档的对应小节；其余知识库直接用卡片自带的小节。
  const present = (card: StructuredCard): StructuredCard => {
    const english = demo.sections(card.id, card.excerpt);
    return english ? { ...card, sections: english } : card;
  };
  const byKind: Record<InsightKind, StructuredCard[] | undefined> = {
    line: lines.data?.map(present),
    loop: cycles.data?.map(present),
    sys: systems.data?.map(present),
    model: resolveThinkingModels(modelCards.data, legacyModels.data).map((model) => {
      const card = (modelCards.data || []).find((item) => item.id === model.pageId);
      const english = card ? demo.sections(card.id, card.excerpt) : undefined;
      return {
        id: model.pageId,
        title: model.title,
        excerpt: model.excerpt ?? "",
        sections: english ?? model.sections,
      };
    }),
  };

  const stageIds = useMemo(() => new Set((lifeMap.data?.stages || []).map((stage) => stage.page.id)), [lifeMap.data]);
  const cards = byKind[it] || [];
  const needle = query.trim().toLocaleLowerCase();
  const filtered = cards.filter((card) => !needle || `${card.title} ${card.excerpt} ${card.sections.map((section) => `${section.heading} ${section.body}`).join(" ")}`.toLocaleLowerCase().includes(needle));
  const selectedId = params.get("item");
  const selected = filtered.find((card) => card.id === selectedId) || filtered[0];
  const position = selected ? filtered.findIndex((card) => card.id === selected.id) : -1;
  const pageTags = (card?: StructuredCard) => shownTags(pages?.find((page) => page.id === card?.id)?.tags || []);
  const [detailRoot, detailCols, pager] = useColumnPager(`${it}:${selected?.id}:${needle}`, pagerStart(useLocation().state));

  function selectItem(id: string, state?: { pager: "end" }) {
    const next = new URLSearchParams(params); next.set("it", it); next.set("item", id);
    navigate({ search: `?${next}` }, state ? { state } : undefined);
    setFull(false);
  }
  function move(delta: 1 | -1) {
    const next = filtered[position + delta];
    if (!next) return;
    // 往回翻到上一条时落在它的最后一栏，接着往回翻。
    const go = () => selectItem(next.id, delta < 0 ? pagerFromEnd : undefined);
    if (turn) turn(delta > 0 ? "forward" : "backward", go);
    else go();
  }
  function switchKind(next: InsightKind) {
    const go = () => { setParams({ it: next }); setQuery(""); setFull(false); };
    if (turn) turn(next > it ? "forward" : "backward", go);
    else go();
  }

  const kindMeta = KINDS.find((kind) => kind.id === it)!;
  const title = (card: StructuredCard) => demo.heading(card.id, card.excerpt) || demo.title(card.title);
  const small = (card: StructuredCard) => {
    const tags = pageTags(card);
    if (tags.length) return tags.slice(0, 3).map((tag) => demo.tag(tag)).join(" · ");
    const heading = card.sections[0]?.heading;
    return card.updatedAt || (heading ? demo.sectionHeading(heading) : "");
  };

  let body: ReactNode = null;
  if (selected) {
    const links = cardLinks(selected);
    body = <>
      <div className="e">{t(kindMeta.name)}</div>
      <h3>{title(selected)}</h3>
      {pageTags(selected).length ? <div className="tgs">{pageTags(selected).slice(0, 4).map((tag) => <span key={tag} className="chip">{demo.tag(tag)}</span>)}</div> : null}
      {it === "loop" ? <>
        <div className="cyc">{cycleFlowParts(selected).flatMap((part, index) => index ? [<i key={`a${index}`}>→</i>, <span key={`p${index}`} className="p">{part}</span>] : [<span key={`p${index}`} className="p">{part}</span>])}<i>↺</i><em>{t("又回到开头")}</em></div>
        <div>{([["循环定义", insightSectionText(selected, "循环")], ["代价", insightSectionText(selected, "代价")]] as Array<[string, string]>).map(([label, text]) => text ? <div key={label} className="kv"><i>{t(label)}</i><span>{text}</span></div> : null)}</div>
        <div className="brk">✎ {t("有效中断")}<small>{inline(insightSectionText(selected, "中断") || t(UNSOLVED), setReading)}</small></div>
      </> : null}
      {it === "model" ? <>
        {(full ? selected.sections : selected.sections.slice(0, 2)).map((section) => <div key={section.heading} className="kv"><i>{demo.sectionHeading(section.heading)}</i><span>{inline(section.body, setReading)}</span></div>)}
        {selected.sections.length > 2 ? <button type="button" className="lk sm" aria-expanded={full} onClick={() => setFull((value) => !value)}>{full ? t("收起完整模型") : t("阅读完整模型 ›")}</button> : null}
      </> : null}
      {it === "line" || it === "sys" ? selected.sections.map((section) => <div key={section.heading} className="sec"><div className="pencil-note">{demo.sectionHeading(section.heading)}</div><p>{inline(section.body, setReading)}</p></div>) : null}
      {it === "line" && !selected.sections.length ? <p>{insightExcerpt(insightCardDetail(selected), 240)}</p> : null}
      {links.length ? <>
        <div className="pencil-note insight-links-note">{t("牵出的线索")}</div>
        <div className="stc">{links.slice(0, 6).map((link) => stageIds.has(link.id)
          ? <button key={link.id} type="button" className="chip" onClick={() => { const go = () => navigate(`/timeline?stage=${encodeURIComponent(link.id)}`); if (turn) turn("forward", go); else go(); }}>{t("阶段 · ${name}", { name: link.label })}</button>
          : <button key={link.id} type="button" className="chip" onClick={() => setReading(link.id)}>{t("原文 · ${name}", { name: link.label })}</button>)}</div>
      </> : null}
    </>;
  }

  return <>
    <BookPage page="insight" title={t("理解自己")} sub={t("主线、循环、系统与模型")}
      pager={pager}
      neighbors={{
        previous: position > 0 ? () => move(-1) : undefined,
        next: position >= 0 && position < filtered.length - 1 ? () => move(1) : undefined,
      }}
      overlay={reading ? <BookPageReader pageId={reading} revision={revision} note={t("从一条理解里牵出的原文")} onClose={() => setReading("")} /> : undefined}
      tools={<>
        <button type="button" disabled={position <= 0} onClick={() => move(-1)}>‹ {t("上一条")}</button>
        <span>{position >= 0 ? `${position + 1} / ${filtered.length}` : ""}</span>
        <button type="button" disabled={position < 0 || position >= filtered.length - 1} onClick={() => move(1)}>{t("下一条")} ›</button>
      </>}>
      <div className="wr insight-page">
        <div className="lt" role="tablist" aria-label={t("理解的分类")}>
          {KINDS.map((kind) => {
            const count = (byKind[kind.id] || []).length;
            return <button key={kind.id} type="button" role="tab" aria-selected={it === kind.id} aria-pressed={it === kind.id} className={it === kind.id ? "on" : ""} onClick={() => switchKind(kind.id)}>{t(kind.name)}<small className="cn">{count}</small></button>;
          })}
        </div>
        <div className="lcol">
          <label className="sx"><input aria-label={t("在当前分类中查找")} placeholder={t("在当前分类中查找")} value={query} onChange={(event) => setQuery(event.target.value)} /></label>
          <div className="pencil-note insight-count">{t("共 ${count} 条", { count: filtered.length })}</div>
          {filtered.length ? filtered.map((card) => <button key={card.id} type="button" className={`li${selected?.id === card.id ? " on" : ""}`} onClick={() => selectItem(card.id)}>
            <b>{title(card)}</b><small>{small(card)}</small>
          </button>) : <div className="pencil-note insight-count">{cards.length ? t("没有匹配的条目。换一个关键词试试。") : t("还没有形成这一类理解。")}</div>}
        </div>
        <div className="pgs g insight-dtl" ref={detailRoot}><div className="cols dtl insight-cols" ref={detailCols}>
          {body || <p className="book-note">{cards.length ? t("没有匹配的条目。换一个关键词试试。") : t("还没有形成这一类理解。记下几段经历之后，这里会长出来。")}</p>}
        </div></div>
        <PagerMore pager={pager} className="g" />
      </div>
    </BookPage>
    <PageAgentContext context={{
      scope: t("理解自己 · ${kind}", { kind: t(kindMeta.name) }),
      title: selected ? title(selected) : t(kindMeta.name),
      pageId: selected?.id,
      summary: selected ? demo.excerpt(selected.id, selected.excerpt) : t("从当前分类出发，结合证据和反例继续核对。"),
      defaultMode: "write",
      suggestions: [
        t("我想补充一段与「${title}」有关的新经历，请更新当前内容及受影响的关联页。", { title: selected ? title(selected) : "" }),
        t("请结合当前内容和原始证据，指出一个可能遗漏的反例或竞争解释。"),
      ],
    }} />
  </>;
};
