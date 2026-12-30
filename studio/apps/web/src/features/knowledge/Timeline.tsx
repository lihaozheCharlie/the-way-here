import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { LifeMapView, LifeStageView, WikiPageSummary } from "@the-way-here/shared";
import { useI18n, useDemoLabels } from "../../shared/i18n";
import { useApi } from "../../shared/use-api";
import { useRememberedPreview } from "../../shared/use-remembered-preview";
import { Loading } from "../../shared/ui";
import { PageAgentContext } from "../desktop/InspectorContext";
import { openContextAgent } from "../collaboration/model";
import { ReadOnlyPageDialog } from "./ReadOnlyPageDialog";
import {
  TRACK_AXIS_H,
  TRACK_LANE_H,
  TRACK_ROW_GAP,
  clampPointerLeft,
  cleanEventExcerpt,
  layoutLifeTrack,
  nowDecimalYear,
  nowStageId,
  orderStageEvents,
  orderedStageSpans,
  pickStageId,
  stageHeadTitle,
  stageShortLabel,
  stepStageIndex,
  type StageSpan,
} from "./life-track";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

const stripListNumber = (title: string) => title
  .replace(/^\d{4}[-./]\d{1,2}[-./]\d{1,2}\s*/, "")
  .replace(/^\d{1,3}[、.\s]+/, "")
  .trim() || title.trim();

export function Timeline({ revision }: { revision: number }) {
  const { t, locale } = useI18n();
  const demo = useDemoLabels();
  const { data, loading, error } = useApi<LifeMapView>("/api/views/life-map", revision);
  const [params, setParams] = useSearchParams();
  const preview = useRememberedPreview("timeline");
  const [nowYear] = useState(() => nowDecimalYear());

  const stages = useMemo(() => data?.stages || [], [data]);
  const ordered = useMemo(() => orderedStageSpans(stages, nowYear), [stages, nowYear]);
  const layout = useMemo(() => layoutLifeTrack(ordered, nowYear), [ordered, nowYear]);
  const requestedStage = params.get("stage");
  const selectedId = pickStageId(stages, ordered, requestedStage);
  const selectedIndex = ordered.findIndex((span) => span.stage.page.id === selectedId);
  const selected = selectedIndex >= 0 ? ordered[selectedIndex]!.stage : undefined;

  const [swap, setSwap] = useState<{ id?: string; count: number }>({ id: undefined, count: 0 });
  if (selectedId && swap.id !== selectedId) {
    setSwap({ id: selectedId, count: swap.id ? swap.count + 1 : 0 });
  }

  const trackRef = useRef<HTMLElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLElement>(null);
  const pointerRef = useRef<HTMLElement>(null);
  const miniChipsRef = useRef<HTMLDivElement>(null);
  const nodeRefs = useRef(new Map<string, HTMLButtonElement>());
  const didCenterRef = useRef(false);
  const [miniVisible, setMiniVisible] = useState(false);

  const hasStages = Boolean(!loading && data && stages.length);
  const fullTitle = useCallback((page: WikiPageSummary, excerptFallback?: string) =>
    demo.heading(page.relativePath, excerptFallback ?? page.excerpt) || demo.title(page.title), [demo]);
  const stageTitle = useCallback((stage: LifeStageView) =>
    demo.heading(stage.page.relativePath, stage.focus) || demo.title(stage.page.title), [demo]);
  const rangeLabel = useCallback((stage: LifeStageView) => stage.range === "待补充" ? t("待补充") : stage.range, [t]);

  // URL 上始终记当前选中的阶段，这样从知识页带 ?stage= 回来、以及前进后退都对得上。
  useEffect(() => {
    if (!selectedId || requestedStage === selectedId) return;
    setParams((current) => {
      const next = new URLSearchParams(current);
      next.set("stage", selectedId);
      return next;
    }, { replace: true });
  }, [requestedStage, selectedId, setParams]);

  const placePointer = useCallback(() => {
    const track = trackRef.current, scroller = scrollerRef.current, pointer = pointerRef.current;
    const node = selectedId ? nodeRefs.current.get(selectedId) : undefined;
    if (!track || !scroller || !pointer || !node) return;
    const tRect = track.getBoundingClientRect(), sRect = scroller.getBoundingClientRect(), nRect = node.getBoundingClientRect();
    if (!sRect.width || !nRect.width) return;
    pointer.style.left = `${clampPointerLeft(nRect.left - tRect.left + nRect.width / 2, sRect.left - tRect.left, sRect.width)}px`;
  }, [selectedId]);

  // 选中节点居中到轨迹窗口、箭头移到它正下方；进入页面时直接定位不做平滑滚动。
  useIsoLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !selectedId) return;
    const node = nodeRefs.current.get(selectedId);
    if (!node) return;
    const smooth = didCenterRef.current && !prefersReducedMotion();
    didCenterRef.current = true;
    const target = node.offsetLeft + node.offsetWidth / 2 - scroller.clientWidth / 2;
    scroller.scrollTo({ left: Math.max(0, target), behavior: smooth ? "smooth" : "auto" });
    placePointer();
  }, [selectedId, layout, placePointer]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !hasStages) return;
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(placePointer);
    };
    scroller.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : undefined;
    if (trackRef.current) observer?.observe(trackRef.current);
    observer?.observe(scroller);
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      observer?.disconnect();
    };
  }, [hasStages, placePointer]);

  // 轨迹卡片离开主滚动区视口后，顶部浮出迷你切换条。
  useEffect(() => {
    const track = trackRef.current;
    if (!track || !hasStages || typeof IntersectionObserver === "undefined") {
      if (!hasStages) setMiniVisible(false);
      return;
    }
    const mainArea = track.closest(".main-area");
    const observer = new IntersectionObserver(([entry]) => {
      setMiniVisible(Boolean(entry && !entry.isIntersecting));
    }, { root: mainArea instanceof Element ? mainArea : null, threshold: 0 });
    observer.observe(track);
    return () => observer.disconnect();
  }, [hasStages]);

  useEffect(() => {
    const box = miniChipsRef.current;
    if (!box || !selectedId) return;
    const chip = Array.from(box.querySelectorAll<HTMLElement>("button[data-stage-id]")).find((item) => item.dataset.stageId === selectedId);
    if (!chip) return;
    const left = chip.offsetLeft - box.clientWidth / 2 + chip.offsetWidth / 2;
    box.scrollTo({ left: Math.max(0, left), behavior: miniVisible && !prefersReducedMotion() ? "smooth" : "auto" });
  }, [selectedId, miniVisible]);

  const selectStage = useCallback((id: string, replace = false) => {
    setParams((current) => {
      const next = new URLSearchParams(current);
      next.set("stage", id);
      return next;
    }, { replace });
  }, [setParams]);

  const revealDetail = useCallback(() => {
    const detail = detailRef.current;
    if (!detail || typeof window === "undefined") return;
    const top = detail.getBoundingClientRect().top;
    if (top < 76 || top > window.innerHeight * 0.65) {
      detail.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    }
  }, []);

  const step = useCallback((delta: number, opts: { fromNode?: boolean; keepScroll?: boolean } = {}) => {
    const nextIndex = stepStageIndex(selectedIndex, ordered.length, delta);
    if (nextIndex === undefined) return;
    const nextId = ordered[nextIndex]!.stage.page.id;
    selectStage(nextId, true);
    if (opts.fromNode) nodeRefs.current.get(nextId)?.focus();
    if (!opts.keepScroll) revealDetail();
  }, [ordered, revealDetail, selectStage, selectedIndex]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, select, [contenteditable='true'], [contenteditable='']") || target?.isContentEditable) return;
      if (typeof document !== "undefined" && document.querySelector("dialog[open], .command-palette, .desktop-modal-backdrop")) return;
      if (!hasStages || selectedIndex < 0) return;
      event.preventDefault();
      step(event.key === "ArrowLeft" ? -1 : 1, { fromNode: Boolean(target?.closest?.(".lm-node")) });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hasStages, selectedIndex, step]);

  const scrollTrack = (direction: -1 | 1) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    scroller.scrollBy({ left: direction * scroller.clientWidth * 0.7, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  };

  const goNow = () => {
    const id = nowStageId(ordered);
    if (id) selectStage(id);
  };

  const backToTrack = () => {
    trackRef.current?.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  };

  const openStageCapture = (stage: LifeStageView, shortLabel: string) => {
    openContextAgent({
      mode: "write",
      prompt: t("我想起一件属于「${stage}」的重要经历：", { stage: shortLabel }),
      contextOverride: {
        scope: t("人生轨迹"),
        title: stageTitle(stage),
        pageId: stage.page.id,
        summary: demo.excerpt(stage.page.relativePath, stage.focus),
        defaultMode: "write",
        suggestions: [],
      },
    });
  };

  const context = {
    scope: t("人生轨迹"),
    title: selected ? stageTitle(selected) : t("人生阶段"),
    pageId: selected?.page.id,
    summary: selected ? demo.excerpt(selected.page.relativePath, selected.focus) : t("沿着阶段与转折回看一路走来的变化。"),
    defaultMode: "write" as const,
    suggestions: [
      t("我想起一件属于这个阶段的重要经历，请帮我判断应该补充到哪里。"),
      t("结合这个阶段的证据，帮我梳理它如何影响了后来的选择。"),
      t("这个阶段还有一条并行的人生线没有记录，请帮我补充。"),
    ],
  };

  const chipLabelFor = (span: StageSpan) => stageShortLabel(stageTitle(span.stage));
  const chipLabelCounts = new Map<string, number>();
  for (const span of ordered) {
    const label = chipLabelFor(span);
    chipLabelCounts.set(label, (chipLabelCounts.get(label) || 0) + 1);
  }
  const chipLabel = (span: StageSpan) => {
    const short = chipLabelFor(span);
    return (chipLabelCounts.get(short) || 0) > 1 ? stageHeadTitle(stageTitle(span.stage)) : short;
  };

  const count = (data?.stages.length || 0) + (data?.events.length || 0);

  return (
    <div className="life-track-page">
      {selected ? <div className={`lm-mini-slot${miniVisible ? " is-visible" : ""}`}>
        <nav className="lm-mini" aria-label={t("人生阶段快速切换")} aria-hidden={!miniVisible} inert={!miniVisible}>
          <div className="lm-mini-inner">
            <button type="button" className="lm-tbtn lm-icon-btn" aria-label={t("上一段")} disabled={selectedIndex <= 0} onClick={() => step(-1, { keepScroll: true })}><span aria-hidden="true">‹</span></button>
            <div className="lm-mini-chips" ref={miniChipsRef}>
              {ordered.map((span) => {
                const on = span.stage.page.id === selectedId;
                return <button key={span.stage.page.id} type="button" data-stage-id={span.stage.page.id}
                  className={`lm-mchip${span.stage.lane > 0 ? " is-par" : ""}${on ? " is-selected" : ""}`}
                  aria-pressed={on} aria-controls="life-stage-detail" title={stageTitle(span.stage)}
                  onClick={() => selectStage(span.stage.page.id, true)}>{chipLabel(span)}</button>;
              })}
            </div>
            <button type="button" className="lm-tbtn lm-icon-btn" aria-label={t("下一段")} disabled={selectedIndex < 0 || selectedIndex >= ordered.length - 1} onClick={() => step(1, { keepScroll: true })}><span aria-hidden="true">›</span></button>
            <button type="button" className="lm-tbtn is-primary" onClick={backToTrack}>{t("回到轨迹")} <span aria-hidden="true">↑</span></button>
          </div>
        </nav>
      </div> : null}

      <header className="lm-banner">
        <div>
          <h1>{t("人生轨迹")}</h1>
          <p>{t("沿着阶段与转折回看一路走来的变化。保留时间顺序，也保留同一时期并行发生的人生线索。")}</p>
        </div>
        <div className="lm-banner-count"><b>{count}</b><span>{t("个阶段与转折")}</span></div>
      </header>

      {loading ? <div className="lm-state-card"><Loading label={t("正在展开人生轨迹")} /></div>
      : error || !data ? <div className="lm-state-card"><p className="lm-empty" role="alert">{error ? t(error) : t("暂无人生阶段")}</p></div>
      : !selected ? <div className="lm-state-card"><p className="lm-empty">{t("还没有人生阶段。写下一段经历之后，这里会长出第一段。")}</p></div>
      : <>
        <section className="lm-track" ref={trackRef} aria-label={t("人生阶段时间线")}>
          <div className="lm-track-head">
            <h2>{t("轨迹")} <small>{t("点击任一节点，下方显示该阶段详情")}</small></h2>
            <div className="lm-legend" aria-hidden="true">
              <span className="lm-lg-main"><i />{t("人生主线")}</span>
              {layout.rows.length > 1 ? <span className="lm-lg-par"><i />{t("并行人生线")}</span> : null}
              <span className="lm-lg-turn"><i />{t("转折事件数")}</span>
            </div>
            <div className="lm-track-tools">
              <button type="button" className="lm-tbtn" aria-label={t("向过去滚动")} onClick={() => scrollTrack(-1)}><span aria-hidden="true">‹</span> {t("更早")}</button>
              <button type="button" className="lm-tbtn" aria-label={t("向现在滚动")} onClick={() => scrollTrack(1)}>{t("更近")} <span aria-hidden="true">›</span></button>
              <button type="button" className="lm-tbtn is-primary" onClick={goNow}>{t("回到现在")}</button>
            </div>
          </div>
          <div className="lm-rail">
            <div className="lm-lane-labels" aria-hidden="true" style={{ paddingTop: TRACK_AXIS_H, gap: TRACK_ROW_GAP }}>
              {layout.rows.map((row) => <span key={row.row} className={row.parallel ? "is-par" : ""} style={{ height: TRACK_LANE_H }}>
                {locale === "zh" ? (row.parallel ? <>并行<br />人生线</> : <>人生<br />主线</>) : t(row.labelKey)}
              </span>)}
            </div>
            <div className="lm-scroller-wrap">
              <div className="lm-scroller" ref={scrollerRef}>
                <div className="lm-canvas" style={{ width: layout.width, height: layout.height }}>
                  <div className="lm-axis" style={{ height: TRACK_AXIS_H }} aria-hidden="true">
                    {layout.ticks.map((tick) => <span key={tick.year}>
                      <i className={`lm-tick${tick.major ? " is-major" : ""}`} style={{ left: tick.x }} />
                      {tick.major ? <span className="lm-year" style={{ left: tick.x }}>{tick.year}</span> : null}
                    </span>)}
                    <b className="lm-now-pill" style={{ left: layout.nowX }}>{t("现在")}</b>
                  </div>
                  {layout.gridYears.map((grid) => <i key={`grid-${grid.year}`} className="lm-grid-line" style={{ left: grid.x }} aria-hidden="true" />)}
                  {layout.rows.map((row) => <i key={`lane-${row.row}`} className={`lm-lane-bg${row.parallel ? " is-par" : ""}`}
                    style={{ top: TRACK_AXIS_H + row.row * (TRACK_LANE_H + TRACK_ROW_GAP), height: TRACK_LANE_H }} aria-hidden="true" />)}
                  <i className="lm-now-line" style={{ left: layout.nowX }} aria-hidden="true" />
                  {ordered.map((span) => {
                    const node = layout.nodeById[span.stage.page.id];
                    if (!node) return null;
                    const title = stageTitle(span.stage);
                    const range = rangeLabel(span.stage);
                    const turnCount = span.stage.relatedEvents.length;
                    const isSelected = span.stage.page.id === selectedId;
                    const ariaLabel = t("${title}，${range}，${count} 个关键事件", { title, range, count: turnCount });
                    return <button key={span.stage.page.id} ref={(el) => { if (el) nodeRefs.current.set(span.stage.page.id, el); else nodeRefs.current.delete(span.stage.page.id); }}
                      type="button" data-node-id={span.stage.page.id}
                      className={`lm-node${node.parallel ? " is-par" : ""}${isSelected ? " is-selected" : ""}`}
                      style={{ left: node.left, top: node.top, width: node.width, height: TRACK_LANE_H }}
                      aria-pressed={isSelected} aria-label={ariaLabel} aria-controls="life-stage-detail" title={`${title} · ${range}`}
                      onClick={() => selectStage(span.stage.page.id)}>
                      <b>{stageHeadTitle(title)}</b>
                      <small>{range}</small>
                      {turnCount > 0 ? <span className="lm-badge" aria-hidden="true">{turnCount}</span> : null}
                    </button>;
                  })}
                </div>
              </div>
            </div>
          </div>
          <i ref={pointerRef} className="lm-pointer" aria-hidden="true" />
        </section>

        <section id="life-stage-detail" ref={detailRef} className={`lm-detail${selected.lane > 0 ? " is-par" : ""}`} aria-label={t("阶段详情")}>
          <p className="lm-sr-only" role="status">{stageTitle(selected)} · {rangeLabel(selected)}</p>
          {swap.count > 0 ? <span key={`sweep-${swap.count}`} className="lm-sweep" aria-hidden="true" /> : null}
          <div key={swap.count} className={`lm-detail-inner${swap.count > 0 ? " is-swapping" : ""}`}>
            <div className="lm-detail-head">
              <div className="lm-detail-titles">
                <div className="lm-meta">
                  <span className={`lm-tag${selected.lane > 0 ? " is-par" : ""}`}>{selected.lane > 0 ? t("并行人生线") : t("人生主线")}</span>
                  <span className="lm-range">{rangeLabel(selected)}</span>
                  {selected.current ? <span className="lm-tag is-turn">{t("当前阶段")}</span> : null}
                </div>
                <h3><button type="button" className="lm-title-btn" title={t("打开阶段全文")} onClick={() => preview.open(selected.page.id)}>{stageTitle(selected)}</button></h3>
                <p>{demo.excerpt(selected.page.relativePath, selected.focus)}</p>
              </div>
              <div className="lm-stepper">
                <span className="lm-pos">{selectedIndex + 1} / {ordered.length}</span>
                <div className="lm-step-row">
                  <button type="button" className="lm-tbtn" disabled={selectedIndex <= 0} onClick={() => step(-1)}><span aria-hidden="true">‹</span> {t("上一段")}</button>
                  <button type="button" className="lm-tbtn" disabled={selectedIndex < 0 || selectedIndex >= ordered.length - 1} onClick={() => step(1)}>{t("下一段")} <span aria-hidden="true">›</span></button>
                </div>
              </div>
            </div>
            <div className="lm-detail-body">
              <div className="lm-col">
                <h4>{t("关键事件")} <em>{selected.relatedEvents.length}</em></h4>
                {selected.relatedEvents.length ? <div className="lm-events">
                  {orderStageEvents(selected.relatedEvents).map((event) => {
                    const rawTitle = fullTitle(event);
                    const eventTitle = stripListNumber(rawTitle);
                    const desc = cleanEventExcerpt(demo.excerpt(event.relativePath, event.excerpt));
                    return <button key={event.id} type="button" className="lm-event" onClick={() => preview.open(event.id)}>
                      <time>{event.start ? event.start.slice(0, 10) : t("日期待补")}</time>
                      <span className="lm-event-copy"><b>{eventTitle}</b>{desc ? <span>{desc}</span> : null}</span>
                      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 3l5 5-5 5" /></svg>
                    </button>;
                  })}
                </div> : <p className="lm-empty">{t("这个阶段还没有关联的关键事件。")}</p>}
              </div>
              <div className="lm-col is-aside">
                {([
                  { key: "people", label: t("相关的人"), pages: selected.relatedPeople },
                  { key: "places", label: t("地点"), pages: selected.relatedPlaces },
                  { key: "systems", label: t("生活系统"), pages: selected.relatedSystems },
                ] as Array<{ key: string; label: string; pages: WikiPageSummary[] }>).filter((group) => group.pages.length).map((group) => (
                  <div key={group.key} className="lm-group">
                    <h4>{group.label} <em>{group.pages.length}</em></h4>
                    <div className="lm-chips">{group.pages.map((item) => {
                      const label = group.key === "places" ? fullTitle(item).split(/[：:]/)[0]?.trim() || fullTitle(item) : fullTitle(item);
                      return <button key={item.id} type="button" className="lm-chip" title={fullTitle(item)} onClick={() => preview.open(item.id)}>{label}</button>;
                    })}</div>
                  </div>
                ))}
                {selected.relatedLetters.length ? <div className="lm-group">
                  <h4>{t("近况回信")} <em>{selected.relatedLetters.length}</em></h4>
                  <div className="lm-chips">{selected.relatedLetters.map((letter) => <button key={letter.id} type="button" className="lm-chip" onClick={() => preview.open(letter.id)}>
                    {fullTitle(letter)}<small>{letter.start || letter.modifiedAt.slice(0, 10)}</small>
                  </button>)}</div>
                </div> : null}
                {!selected.relatedPeople.length && !selected.relatedPlaces.length && !selected.relatedSystems.length && !selected.relatedLetters.length
                  ? <p className="lm-empty">{t("这一段还没有牵出别的东西。")}</p> : null}
              </div>
            </div>
            <div className="lm-detail-foot">
              <span>{t("想起了属于「${stage}」的一件事？", { stage: chipLabel(ordered[selectedIndex]!) })}</span>
              <button type="button" className="lm-cta" onClick={() => openStageCapture(selected, chipLabel(ordered[selectedIndex]!))}>{t("补充一段经历")}</button>
            </div>
          </div>
        </section>
      </>}

      {preview.pageId ? <ReadOnlyPageDialog key={preview.pageId} pageId={preview.pageId} revision={revision} onClose={preview.close} /> : null}
      <PageAgentContext context={context} />
    </div>
  );
}
