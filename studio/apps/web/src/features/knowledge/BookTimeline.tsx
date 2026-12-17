import { useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import type { LifeMapView, WikiPageSummary } from "@the-way-here/shared";
import { BookPage, PagerMore } from "../../shared/book/BookPage";
import { ChapterCatalog, type CatalogEntry } from "../../shared/book/ChapterCatalog";
import { SheetHead } from "../../shared/book/Sheet";
import { pagerFromEnd, pagerStart, useColumnPager } from "../../shared/book/paging";
import { useBookTurn } from "../../shared/book/turn";
import { pageHref } from "../../shared/routing";
import { useApi } from "../../shared/use-api";
import { uiDateLocale, useDemoLabels, useI18n } from "../../shared/i18n";
import { PageAgentContext } from "../desktop/InspectorContext";
import type { AgentContext } from "../collaboration/model";
import { orderLifeStagesFromPresent } from "./life-atlas";
import { BookPageReader } from "./BookPageReader";

function todayLabel(): string {
  const now = new Date();
  return uiDateLocale() === "en"
    ? new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", day: "numeric" }).format(now)
    : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/**
 * 人生轨迹有两页。/timeline 是阶段目录，从现在往回排；/timeline?stage=… 是其中一段，一整页纸。
 * 点目录里的一段翻过去，纸上的「‹ 人生轨迹」翻回目录。
 */
export function BookTimeline({ revision }: { revision: number }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const navigate = useNavigate();
  const location = useLocation();
  const turn = useBookTurn();
  const [params] = useSearchParams();
  const [reading, setReading] = useState("");
  const { data, loading, error } = useApi<LifeMapView>("/api/views/life-map", revision);

  const heading = (page: WikiPageSummary) => demo.heading(page.relativePath, page.excerpt) || demo.title(page.title);
  const range = (stage: LifeMapView["stages"][number]) => stage.range === "待补充" ? t("待补充") : stage.range;
  // 目录上点了哪一段，记在地址里，那是另一页（纸页）。
  const ordered = data ? orderLifeStagesFromPresent(data.stages) : [];
  const selected = ordered.find((stage) => stage.page.id === params.get("stage"));
  const position = selected ? ordered.indexOf(selected) : -1;
  const [catalogRoot, catalogCols, catalogPager] = useColumnPager("timeline");
  const [bodyRoot, bodyCols, pager] = useColumnPager(selected?.page.id, pagerStart(location.state));

  function go(to: string, direction: "forward" | "backward" = "forward", state?: { pager: "end" }) {
    if (turn) turn(direction, () => navigate(to, state ? { state } : undefined)); else navigate(to, state ? { state } : undefined);
  }
  // 往回翻到上一段时落在它的最后一栏，接着往回翻。
  const openStage = (stage: (typeof ordered)[number], direction: 1 | -1 = 1) => go(`/timeline?stage=${encodeURIComponent(stage.page.id)}`, direction > 0 ? "forward" : "backward", direction < 0 ? pagerFromEnd : undefined);
  const title = t("人生轨迹");
  const note = <BookPage page={selected ? "stage" : "timeline"} title={title} sub={t("沿着阶段与转折回看一路走来的变化。")}>
    <div className="wr"><p className="book-note" role={error ? "alert" : "status"}>{error ? t("这一页暂时读不出来，请刷新重试。") : t("正在展开人生轨迹…")}</p></div>
  </BookPage>;
  if (loading) return note;
  if (error || !data) return <BookPage page="timeline" title={title} sub={t("沿着阶段与转折回看一路走来的变化。")}>
    <div className="wr"><p className="book-note" role="alert">{error ? t("这一页暂时读不出来，请刷新重试。") : t("暂无人生阶段")}</p></div>
  </BookPage>;

  const lane = (stage: (typeof ordered)[number]) => stage.lane > 0 ? t("并行人生线") : t("人生主线");
  const entries: CatalogEntry[] = [
    { key: "now", label: t("回到此刻"), meta: t("现在 · ${date}", { date: todayLabel() }), to: "/", pick: () => go("/") },
    ...ordered.map((stage): CatalogEntry => ({
      key: stage.page.id, label: demo.title(stage.page.title), to: `/timeline?stage=${encodeURIComponent(stage.page.id)}`, pick: () => openStage(stage),
      meta: <>{range(stage)}{" · "}{lane(stage)}{stage.relatedEvents.length ? t(" · ${count} 个转折", { count: stage.relatedEvents.length }) : ""}</>,
      note: demo.excerpt(stage.page.relativePath, stage.focus) || undefined,
    })),
  ];
  const reader = reading ? <BookPageReader pageId={reading} revision={revision} note={t("从人生轨迹里点开的原文")} onClose={() => setReading("")} /> : undefined;
  const context = {
    scope: title,
    title: selected ? demo.title(selected.page.title) : t("人生阶段"),
    pageId: selected?.page.id,
    summary: selected ? demo.excerpt(selected.page.relativePath, selected.focus) : t("沿着阶段与转折回看一路走来的变化。"),
    defaultMode: "write",
    suggestions: [t("我想起一件属于这个阶段的重要经历，请帮我判断应该补充到哪里。"), t("结合这个阶段的证据，帮我梳理它如何影响了后来的选择。")],
  } satisfies AgentContext;

  if (!selected) return <>
    <BookPage page="timeline" title={title} sub={t("${count} 个阶段与转折", { count: data.stages.length + data.events.length })} pager={catalogPager} overlay={reader}>
      <div className="wr">
        <ChapterCatalog label={title} pager={[catalogRoot, catalogCols, catalogPager]} groups={[{ key: "stages", entries }]}
          empty={ordered.length ? undefined : <p className="book-note">{t("还没有人生阶段。写下一段经历之后，这里会长出第一段。")}</p>} />
      </div>
    </BookPage>
    <PageAgentContext context={context} />
  </>;

  // 这一段牵出的东西分三组放在右边的窄栏里；每一枚点得动，翻到对应的那一页。
  const groups: Array<{ key: string; label: string; pages: WikiPageSummary[]; open: (page: WikiPageSummary) => void }> = ([
    { key: "people", label: "相关的人", pages: selected.relatedPeople, open: (page: WikiPageSummary) => go(`${pageHref(page.id)}?from=stage&stage=${encodeURIComponent(selected.page.id)}`) },
    { key: "places", label: "地点", pages: selected.relatedPlaces, open: (page: WikiPageSummary) => setReading(page.id) },
    { key: "systems", label: "生活系统", pages: selected.relatedSystems, open: (page: WikiPageSummary) => go(`/insights?${new URLSearchParams({ it: "sys", item: page.id })}`) },
  ]).filter((group) => group.pages.length);
  return <>
    <BookPage page="stage" pager={pager} overlay={reader}
      neighbors={{ previous: position > 0 ? () => openStage(ordered[position - 1]!, -1) : undefined, next: position >= 0 && position < ordered.length - 1 ? () => openStage(ordered[position + 1]!) : undefined }}
      tools={<>
        <button type="button" disabled={position <= 0} onClick={() => openStage(ordered[position - 1]!, -1)}>‹ {t("上一段")}</button>
        <span>{position >= 0 ? `${position + 1} / ${ordered.length}` : ""}</span>
        <button type="button" disabled={position < 0 || position >= ordered.length - 1} onClick={() => openStage(ordered[position + 1]!)}>{t("下一段")} ›</button>
      </>}>
      <div className="wr sheet timeline-sheet">
        <div className="sheet-main">
          <SheetHead meta={<>{range(selected)}{" · "}{lane(selected)}</>} title={demo.title(selected.page.title)} />
          <div className="pgs" ref={bodyRoot}><div className="cols sh" ref={bodyCols}>
            <p className="lead">{demo.excerpt(selected.page.relativePath, selected.focus)}</p>
            <div className="pencil-note">{t("关键事件　${count}", { count: selected.relatedEvents.length })}</div>
            <div className="evl">{selected.relatedEvents.length ? selected.relatedEvents.map((event) => <button key={event.id} type="button" className="evr" data-entry onClick={() => setReading(event.id)}>
              <time>{event.start || t("日期待补")}</time>
              <b>{heading(event).replace(/^\d+\s*/, "")}</b>
              <span>{demo.excerpt(event.relativePath, event.excerpt).slice(0, 34)}…</span>
            </button>) : <p className="book-note">{t("这个阶段还没有关联的关键事件。")}</p>}</div>
          </div></div>
          <PagerMore pager={pager} />
        </div>
        <aside className="marg" aria-label={t("这一段里的联系")}>
          {groups.map((group) => <div key={group.key} className="tgroup">
            <div className="pencil-note">{t(group.label)}{" "}<small>{group.pages.length}</small></div>
            <div className="lv">{group.pages.map((page) => <button key={page.id} type="button" className="chip" onClick={() => group.open(page)}>{group.key === "places" ? heading(page).split(/[：:]/)[0]?.trim() : heading(page)}</button>)}</div>
          </div>)}
          {selected.relatedLetters.length ? <div className="tgroup">
            <div className="pencil-note">{t("近况回信")}</div>
            <div className="lv">{selected.relatedLetters.map((letter) => <button key={letter.id} type="button" className="chip" onClick={() => go(`/letters?${new URLSearchParams({ letter: letter.id })}`)}>{heading(letter)}<small>{letter.start || letter.modifiedAt.slice(0, 10)}</small></button>)}</div>
          </div> : null}
          {!groups.length && !selected.relatedLetters.length ? <p className="book-note">{t("这一段还没有牵出别的东西。")}</p> : null}
        </aside>
      </div>
    </BookPage>
    <PageAgentContext context={context} />
  </>;
}

