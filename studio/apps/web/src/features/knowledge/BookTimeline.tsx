import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { LifeMapView, WikiPageSummary } from "@the-way-here/shared";
import { BookPage, PagerMore } from "../../shared/book/BookPage";
import { useColumnPager } from "../../shared/book/paging";
import { useBookTurn } from "../../shared/book/turn";
import { useApi } from "../../shared/use-api";
import { uiDateLocale, useDemoLabels, useI18n } from "../../shared/i18n";
import { PageAgentContext } from "../desktop/InspectorContext";
import { orderLifeStagesFromPresent } from "./life-atlas";
import { BookPageReader } from "./BookPageReader";

function todayLabel(): string {
  const now = new Date();
  return uiDateLocale() === "en"
    ? new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", day: "numeric" }).format(now)
    : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** 一个阶段的一段关系：可折叠，收起状态记在这一个阶段名下。 */
function StageGroup({ label, pages, collapsed, toggle, onLeaf, heading }: {
  label: string;
  pages: WikiPageSummary[];
  collapsed: string[];
  toggle: () => void;
  onLeaf: (page: WikiPageSummary) => void;
  heading: (page: WikiPageSummary) => string;
}) {
  const { t } = useI18n();
  if (!pages.length) return null;
  const closed = collapsed.includes(label);
  return <div className="tr3">
    <button type="button" className="tg" aria-expanded={!closed} onClick={toggle}>{closed ? "▸" : "▾"} {t(label)}<small>{pages.length}</small></button>
    {closed ? null : <div className="lv">{pages.map((page) => <button key={page.id} type="button" className="chip" onClick={() => onLeaf(page)}>{heading(page)}</button>)}</div>}
  </div>;
}

/** 已有理解 · 人生轨迹：左边阶段列表（现在在最上），右边这一段的细节，方格纸。 */
export function BookTimeline({ revision }: { revision: number }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const navigate = useNavigate();
  const turn = useBookTurn();
  const [params, setParams] = useSearchParams();
  const [collapsedByStage, setCollapsedByStage] = useState<Record<string, string[]>>({});
  const [reading, setReading] = useState("");
  const { data, loading, error } = useApi<LifeMapView>("/api/views/life-map", revision);

  const heading = (page: WikiPageSummary) => demo.heading(page.relativePath, page.excerpt) || demo.title(page.title);

  const ordered = data ? orderLifeStagesFromPresent(data.stages) : [];
  const requested = params.get("stage");
  const selected = ordered.find((stage) => stage.page.id === requested) || ordered.find((stage) => stage.current && stage.lane === 0) || ordered[0];
  const [detailRoot, detailCols, pager] = useColumnPager(selected?.page.id);

  if (loading) {
    return <BookPage page="timeline" title={t("人生轨迹")} sub={t("沿着阶段与转折回看一路走来的变化。")}>
      <div className="wr"><p className="book-note" role="status">{t("正在展开人生轨迹…")}</p></div>
    </BookPage>;
  }
  if (error || !data) {
    return <BookPage page="timeline" title={t("人生轨迹")} sub={t("沿着阶段与转折回看一路走来的变化。")}>
      <div className="wr"><p className="book-note" role="alert">{error ? t(error) : t("暂无人生阶段")}</p></div>
    </BookPage>;
  }

  const selectStage = (id: string) => {
    const go = () => setParams(id === ordered[0]?.page.id ? {} : { stage: id });
    if (turn) turn("forward", go);
    else go();
  };
  const collapsed = selected ? collapsedByStage[selected.page.id] || [] : [];
  const toggleGroup = (label: string) => {
    if (!selected) return;
    setCollapsedByStage((current) => {
      const currentForStage = current[selected.page.id] || [];
      const nextForStage = currentForStage.includes(label) ? currentForStage.filter((item) => item !== label) : [...currentForStage, label];
      return { ...current, [selected.page.id]: nextForStage };
    });
  };

  function goTo(to: string) {
    if (turn) turn("forward", () => navigate(to));
    else navigate(to);
  }

  return <>
    <BookPage page="timeline" title={t("人生轨迹")} sub={t("${count} 个阶段与转折", { count: data.stages.length + data.events.length })} pager={pager}>
      <div className="wr timeline-page">
        <div className="tlist">
          <button type="button" className="tn now" onClick={() => goTo("/")}>
            <span className="dot" aria-hidden="true" />
            <span className="tx"><i>{t("现在 · ${date}", { date: todayLabel() })}</i><b>{t("回到此刻")}</b></span>
          </button>
          {ordered.map((stage) => <button key={stage.page.id} type="button" className={`tn${selected?.page.id === stage.page.id ? " on" : ""}`} aria-pressed={selected?.page.id === stage.page.id} onClick={() => selectStage(stage.page.id)}>
            <span className="dot" aria-hidden="true" />
            <span className="tx">
              <i>{stage.range === "待补充" ? t("待补充") : stage.range}</i>
              <b>{demo.title(stage.page.title)}</b>
              <em>{demo.excerpt(stage.page.relativePath, stage.focus)}</em>
              <small>{stage.lane > 0 ? t("并行人生线") : t("人生主线")}{stage.relatedEvents.length ? t(" · ${count} 个转折", { count: stage.relatedEvents.length }) : ""}</small>
            </span>
          </button>)}
          {!ordered.length ? <p className="book-note">{t("还没有人生阶段。写下一段经历之后，这里会长出第一段。")}</p> : null}
        </div>
        {selected ? <>
          <div className="pgs g timeline-dtl" ref={detailRoot}><div className="cols dtl timeline-cols" ref={detailCols}>
            <div className="e">{selected.range === "待补充" ? t("待补充") : selected.range}</div>
            <h3>{demo.title(selected.page.title)}</h3>
            <div className="tt">{selected.lane > 0 ? t("并行人生线") : t("人生主线")}</div>
            <p>{demo.excerpt(selected.page.relativePath, selected.focus)}</p>
            <div className="pencil-note timeline-note">{t("这一段的关系图")}</div>
            <div className="tree">
              <div className="root">{demo.title(selected.page.title)}</div>
              <StageGroup label="相关的人" pages={selected.relatedPeople} collapsed={collapsed} toggle={() => toggleGroup("相关的人")}
                onLeaf={(page) => goTo(`/relationships?person=${encodeURIComponent(page.id)}`)}
                heading={heading} />
              <StageGroup label="地点" pages={selected.relatedPlaces} collapsed={collapsed} toggle={() => toggleGroup("地点")}
                onLeaf={(page) => setReading(page.id)}
                heading={heading} />
              <StageGroup label="生活系统" pages={selected.relatedSystems} collapsed={collapsed} toggle={() => toggleGroup("生活系统")}
                onLeaf={(page) => goTo(`/insights?${new URLSearchParams({ it: "sys", item: page.id })}`)}
                heading={heading} />
            </div>
            <div className="pencil-note timeline-note">{t("关键事件　${count}", { count: selected.relatedEvents.length })}</div>
            <div className="evl">
              {selected.relatedEvents.length ? selected.relatedEvents.map((event) => <button key={event.id} type="button" className="evr" onClick={() => setReading(event.id)}>
                <time>{event.start || t("日期待补")}</time>
                <b>{heading(event).replace(/^\d+\s*/, "")}</b>
                <span>{demo.excerpt(event.relativePath, event.excerpt).slice(0, 34)}…</span>
              </button>) : <p className="book-note">{t("这个阶段还没有关联的关键事件。")}</p>}
            </div>
            {selected.relatedLetters.length ? <>
              <div className="pencil-note timeline-note">{t("近况回信")}</div>
              <div className="evl">{selected.relatedLetters.map((letter) => <button key={letter.id} type="button" className="li" onClick={() => goTo(`/letters?${new URLSearchParams({ letter: letter.id })}`)}>
                <b>{heading(letter)}</b><small>{letter.start || letter.modifiedAt.slice(0, 10)}</small>
              </button>)}</div>
            </> : null}
          </div></div>
          <PagerMore pager={pager} className="g" />
        </> : null}
      </div>
    </BookPage>
    {reading ? <BookPageReader pageId={reading} revision={revision} note={t("从人生轨迹里点开的原文")} onClose={() => setReading("")} /> : null}
    <PageAgentContext context={{
      scope: t("人生轨迹"),
      title: selected ? demo.title(selected.page.title) : t("人生阶段"),
      pageId: selected?.page.id,
      summary: selected ? demo.excerpt(selected.page.relativePath, selected.focus) : t("沿着阶段与转折回看一路走来的变化。"),
      defaultMode: "write",
      suggestions: [t("我想起一件属于这个阶段的重要经历，请帮我判断应该补充到哪里。"), t("结合这个阶段的证据，帮我梳理它如何影响了后来的选择。")],
    }} />
  </>;
}
