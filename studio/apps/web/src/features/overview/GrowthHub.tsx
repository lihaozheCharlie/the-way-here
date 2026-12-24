import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent as ReactFocusEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { SectionedPageView, StructuredCard, WikiPage, WikiPageSummary } from "@the-way-here/shared";
import { api } from "../../api";
import { markdownWithoutFrontmatter } from "../../shared/document-model";
import { apiPageHref } from "../../shared/routing";
import { tr, useDemoLabels } from "../../shared/i18n";
import { useApi } from "../../shared/use-api";
import { useDismissLayer } from "../../shared/use-dismiss-layer";
import { PageAgentContext } from "../desktop/InspectorContext";
import { ReadOnlyPageDialog } from "../knowledge/ReadOnlyPageDialog";
import { Empty, Loading } from "../../shared/ui";
import { buildInsightModel, clearReading, INSIGHT_KINDS, kindName, kindQuestion, presentInsightCards, spanPosition, stageReading, storedReading, type Insight, type InsightKind, type InsightModel, type Reading } from "./insights-model";
import { ClueButton, cycleFlowLine, InsightPeek, InsightReading, insightCount, KindIcon, KindTag, sizeText, type OpenInsight } from "./InsightReading";

export function GrowthHub({ revision }: { revision: number }) {
  const demo = useDemoLabels();
  const lines = useApi<StructuredCard[]>("/api/views/cards/personal-lines", revision);
  const cycles = useApi<StructuredCard[]>("/api/views/cards/cycles", revision);
  const systems = useApi<StructuredCard[]>("/api/views/cards/systems", revision);
  const modelCards = useApi<StructuredCard[]>("/api/views/cards/mental-models", revision);
  const legacyModels = useApi<SectionedPageView>("/api/views/mental-models", revision);
  // 页面索引只用来取起止日期和更新时间：它失败不挡页面，只是不显示日期。
  const pages = useApi<WikiPageSummary[]>("/api/pages?sources=false", revision);
  const sources: Array<[InsightKind, typeof lines]> = [["line", lines], ["cycle", cycles], ["system", systems], ["model", modelCards]];
  const failed = sources.find(([, source]) => source.error);
  const loading = pages.loading || legacyModels.loading || sources.some(([, source]) => source.loading);
  const cards = useMemo(() => presentInsightCards({ lines: lines.data, cycles: cycles.data, systems: systems.data, modelCards: modelCards.data, legacyModels: legacyModels.data, pages: pages.data, demo }), [lines.data, cycles.data, systems.data, modelCards.data, legacyModels.data, pages.data, demo]);
  const whole = useWholePages(cards ? [...cards.line, ...cards.cycle, ...cards.system, ...cards.model].filter((card) => !card.sections.length).map((card) => card.id) : [], revision);
  const model = useMemo(() => {
    if (!cards || !whole) return undefined;
    // 没有「##」小节的页面，卡片只带一段摘录，正文和链接只在整个页面里：把整页正文当成一节。
    const fill = (card: StructuredCard): StructuredCard => {
      const page = whole.get(card.id);
      if (card.sections.length || !page) return card;
      const body = markdownWithoutFrontmatter(demo.englishDocument(page.relativePath, page.markdown, page.outgoingLinks) ?? page.renderedMarkdown).replace(/^\s*#\s+.+(?:\n|$)/, "").trim();
      return { ...card, sections: [{ heading: card.title, body }] };
    };
    return buildInsightModel({ line: cards.line.map(fill), cycle: cards.cycle.map(fill), system: cards.system.map(fill), model: cards.model.map(fill) }, pages.data);
  }, [cards, whole, pages.data, demo]);
  if (failed) return <Empty>{tr(kindName(failed[0]))}{tr("：")}{tr(failed[1].error ?? "")}</Empty>;
  if (loading || !model) return <Loading label={tr("正在把经历整理成可用的理解路径")} />;
  return <InsightScroll model={model} revision={revision} />;
}

const noPages = new Map<string, WikiPage>();

/** 页面索引里没有「##」小节的判断页，正文和链接只在整个页面里：单独把这几页取回来。没取完时返回 undefined，页面接着等。 */
function useWholePages(ids: string[], revision: number): Map<string, WikiPage> | undefined {
  const key = ids.join("\n");
  const [loaded, setLoaded] = useState<{ key: string; pages: Map<string, WikiPage> }>();
  useEffect(() => {
    const wanted = key ? key.split("\n") : [];
    if (!wanted.length) return;
    let active = true;
    const controller = new AbortController();
    void Promise.all(wanted.map((id) => api<WikiPage>(apiPageHref(id), { signal: controller.signal }).then((page) => [id, page] as const).catch(() => null)))
      .then((results) => { if (active) setLoaded({ key, pages: new Map(results.filter((item): item is readonly [string, WikiPage] => item !== null)) }); });
    return () => { active = false; controller.abort(); };
  }, [key, revision]);
  return key ? (loaded?.key === key ? loaded.pages : undefined) : noPages;
}

const calm = (): ScrollBehavior => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";

// 收起后摘要重新画过，按下过的那个按钮按记号找回：要么是展开按钮，要么是一枚线索。
function returnTo(host: HTMLElement | undefined, mark: string): HTMLElement | null {
  if (!host) return null;
  const clue = mark.startsWith("clue:") ? mark.slice(5) : "";
  return clue ? host.querySelector<HTMLElement>(`[data-insights-clue="${clue.replace(/"/g, '\\"')}"]`) : host.querySelector<HTMLElement>(`[data-insight-open="${mark}"]`);
}

const clueOf = (target: EventTarget | null) => (target as HTMLElement | null)?.closest<HTMLElement>("[data-insights-clue]") ?? null;

/** 多出来的线索收成「还有 N 个」，null 的位置就是收起来的那一条。 */
function shorten<T>(ids: T[], limit: number): Array<T | null> {
  return ids.length > limit ? [...ids.slice(0, limit), null] : ids;
}

function SpanBar({ insight, span, years = false }: { insight: Insight; span: { from: number; to: number }; years?: boolean }) {
  if (!insight.start || !insight.end) return null;
  const from = spanPosition(insight.start, span), to = spanPosition(insight.end, span);
  const bar = years ? <span className="insights-span-track"><i style={{ left: `${from * 100}%`, width: `${Math.max(1.5, (to - from) * 100)}%` }} /></span>
    : <span className="insights-span"><i style={{ left: `${from * 100}%`, width: `${Math.max(1.5, (to - from) * 100)}%` }} /></span>;
  if (!years) return bar;
  return <span className="insights-span insights-span--years"><em>{insight.start.slice(0, 4)}</em>{bar}<em>{insight.end.slice(0, 4)}</em></span>;
}

/** 一章下面挂的三组线索：谁、叫什么、先露几条。 */
export const chapterClues: ReadonlyArray<readonly [InsightKind, string, number]> = [["system", "落在", 3], ["model", "能用", 3], ["line", "相邻", 4]];

function Chapter({ line, index, model, reading, registerHost, onOpen }: { line: Insight; index: number; model: InsightModel; reading: ReactNode; registerHost: (id: string, node: HTMLElement | null) => void; onOpen: OpenInsight }) {
  const ref = useCallback((node: HTMLElement | null) => registerHost(line.id, node), [line.id, registerHost]);
  const region = `insights-chapter-read-${index}`;
  const open = Boolean(reading);
  const expand = (event: ReactMouseEvent<HTMLButtonElement>) => onOpen(line.id, event.currentTarget);
  const expanded = { "aria-expanded": open, "aria-controls": open ? region : undefined };
  return <article className={`insights-chapter insights-kind-line${open ? " is-open" : ""}`} data-insight-host={line.id} ref={ref} aria-labelledby={`insights-chapter-title-${index}`}>
    <div className="insights-chapter-head">
      <span className="insights-chapter-no">{String(index + 1).padStart(2, "0")}</span>
      <KindTag kind="line" />
      <h2 className="insights-chapter-title" id={`insights-chapter-title-${index}`}><button type="button" onClick={expand} {...expanded} data-insight-open="title">{line.title}</button></h2>
      {open ? null : <SpanBar insight={line} span={model.span} years />}
    </div>
    {reading ? <div className="insights-host-read" id={region}>{reading}</div> : <>
      <button type="button" className="insights-chapter-verdict" onClick={expand} {...expanded} data-insight-open="verdict"><span>{line.verdict || tr("这条主线还没有形成独立的核心判断。")}</span></button>
      {line.links.cycle.length ? <div className="insights-sat">
        {shorten(line.links.cycle, 2).map((id) => {
          if (!id) return <ClueButton key="more" more insight={model.byId.get(line.links.cycle[2]!)!} onOpen={onOpen}>{tr(line.links.cycle.length - 2 === 1 ? "还有 1 个循环" : "还有 ${count} 个循环", { count: line.links.cycle.length - 2 })}</ClueButton>;
          const cycle = model.byId.get(id)!;
          const flow = cycleFlowLine(cycle);
          return <button type="button" className="insights-sat-card insights-kind-cycle" key={id} data-insights-clue={id} onClick={(event) => onOpen(id, event.currentTarget)}><KindIcon kind="cycle" /><b>{cycle.title}</b>{flow ? <small>{flow}</small> : null}</button>;
        })}
      </div> : null}
      <div className="insights-chapter-chips">
        {chapterClues.map(([kind, label, limit]) => {
          const ids = line.links[kind];
          if (!ids.length) return null;
          const rest = ids.length - limit;
          return <Fragment key={kind}><span className="insights-chips-label">{tr(label)}</span>
            {ids.slice(0, limit).map((id) => <ClueButton key={id} insight={model.byId.get(id)!} onOpen={onOpen} />)}
            {rest > 0 ? <ClueButton more insight={model.byId.get(ids[limit]!)!} onOpen={onOpen}>{tr("还有 ${count} 条", { count: rest })}</ClueButton> : null}
          </Fragment>;
        })}
      </div>
      <div className="insights-chapter-foot">
        <button type="button" className="insights-btn insights-btn--ghost" onClick={expand} {...expanded} data-insight-open="read">{tr("读这条主线")}</button>
        <span className="insights-meta">{sizeText(line.sections.length, line.chars)}</span>
      </div>
    </>}
  </article>;
}

function LeftoverCard({ insight, index, reading, registerHost, onOpen }: { insight: Insight; index: number; reading: ReactNode; registerHost: (id: string, node: HTMLElement | null) => void; onOpen: OpenInsight }) {
  const ref = useCallback((node: HTMLElement | null) => registerHost(insight.id, node), [insight.id, registerHost]);
  const region = `insights-leftover-read-${index}`;
  const open = Boolean(reading);
  const expand = (event: ReactMouseEvent<HTMLButtonElement>) => onOpen(insight.id, event.currentTarget);
  const expanded = { "aria-expanded": open, "aria-controls": open ? region : undefined };
  const flow = insight.kind === "cycle" ? cycleFlowLine(insight) : "";
  return <article className={`insights-leftover-card insights-kind-${insight.kind}${open ? " is-open" : ""}`} data-insight-host={insight.id} ref={ref} aria-labelledby={`insights-leftover-title-${index}`}>
    {reading ? <div className="insights-host-read" id={region}>{reading}</div> : <>
      <div className="insights-kind-row"><KindTag kind={insight.kind} />{insight.updatedAt ? <span className="insights-meta">{tr("${date} 更新", { date: insight.updatedAt.slice(5) })}</span> : null}</div>
      <h3 className="insights-leftover-title" id={`insights-leftover-title-${index}`}><button type="button" onClick={expand} {...expanded} data-insight-open="title">{insight.title}</button></h3>
      {insight.verdict ? <button type="button" className="insights-leftover-verdict" onClick={expand} {...expanded} data-insight-open="verdict"><span>{insight.verdict}</span></button> : null}
      {flow ? <small className="insights-leftover-flow">{flow}</small> : null}
      <div><button type="button" className="insights-btn insights-btn--text" onClick={expand} {...expanded} data-insight-open="read">{tr("读这一条")} ›</button></div>
    </>}
  </article>;
}

function InsightScroll({ model, revision }: { model: InsightModel; revision: number }) {
  // 从完整原文回到这一页时，接着读离开前读的那一条。
  const [reading, setReading] = useState<Reading | null>(() => storedReading() ?? null);
  const [peek, setPeek] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const hosts = useRef(new Map<string, HTMLElement>());
  const title = useRef<HTMLHeadingElement>(null);
  // 展开时按下的那个按钮，收起时焦点回到它身上。
  const opener = useRef<{ host: string; button: string } | null>(reading ? { host: reading.host, button: "read" } : null);
  // 收起之后要做的事：章节回到视口顶部，焦点回到当时按下的按钮。摘要重新画过才能找，所以等提交以后再做。
  const closing = useRef<{ host: string; button: string } | null>(null);
  const registerHost = useCallback((id: string, node: HTMLElement | null) => {
    if (node) hosts.current.set(id, node);
    else hosts.current.delete(id);
  }, []);
  // 数据刷新后正在读的那一条可能没了，这时按没展开处理。
  const current = reading && model.byId.has(reading.id) && model.byId.has(reading.host) ? reading : null;
  const readingInsight = current ? model.byId.get(current.id) : undefined;
  const peekInsight = peek ? model.byId.get(peek.id) : undefined;

  // 记下的那一条只用一次。
  useEffect(clearReading, []);

  // 下面几个回调交给读着的正文，指到线索上出预览卡时它们不能变，正文才不用重画。
  const open = useCallback<OpenInsight>((id, trigger) => {
    if (!model.byId.has(id)) return;
    // 在展开着的正文里顺着线索走，留在原处；点别处的线索或章名，就在点到的这一章或这张小卡里读，原先展开的收起。
    const clicked = trigger.closest<HTMLElement>("[data-insight-host]")?.dataset.insightHost;
    const host = (reading && clicked === reading.host ? reading.host : clicked) ?? (model.leftover.some((item) => item.id === id) ? id : model.lines[0]?.id);
    if (!host) return;
    // 换了卡，或者刚从没展开到展开：记下这次按的是哪个按钮，收起时把焦点还给它。
    if (!reading || reading.host !== host) opener.current = { host, button: trigger.dataset.insightsClue ? `clue:${trigger.dataset.insightsClue}` : (trigger.dataset.insightOpen ?? "read") };
    setPeek(null);
    setReading({ id, host });
  }, [model, reading]);
  const close = useCallback(() => {
    closing.current = reading ? opener.current : null;
    opener.current = null;
    setPeek(null);
    setReading(null);
  }, [reading]);
  const step = useCallback((delta: number) => {
    if (!reading || !readingInsight) return;
    const siblings = model.ofKind[readingInsight.kind];
    const next = siblings[siblings.findIndex((item) => item.id === readingInsight.id) + delta];
    if (!next) return;
    // 换到另一条主线时，宿主也换成那一章。
    setReading({ id: next.id, host: next.kind === "line" ? next.id : reading.host });
  }, [reading, readingInsight, model]);
  const leave = useCallback(() => { if (reading) stageReading(reading); }, [reading]);
  const jump = (id: string) => hosts.current.get(id)?.scrollIntoView({ block: "start", behavior: calm() });

  useLayoutEffect(() => {
    if (current) {
      // 展开后章节滚到视口顶部，焦点移到正文标题上。
      hosts.current.get(current.host)?.scrollIntoView({ block: "start", behavior: calm() });
      title.current?.focus({ preventScroll: true });
    } else if (closing.current) {
      // 收起后摘要是重新画的，按下过的那个按钮按记号找回。
      const { host, button } = closing.current;
      closing.current = null;
      const element = hosts.current.get(host);
      element?.scrollIntoView({ block: "start", behavior: calm() });
      returnTo(element, button)?.focus({ preventScroll: true });
    }
  }, [current]);

  // Esc 归最上面一层：预览卡在正文之上，只读弹窗又在这两者之上。
  useDismissLayer(reading !== null, close);
  useDismissLayer(peek !== null, () => setPeek(null), { outside: true });
  const peeking = peek !== null;
  useEffect(() => {
    if (!peeking) return;
    // 一滚动，预览卡就和指着的按钮对不上了。scroll 不冒泡，从捕获上接。
    const hide = () => setPeek(null);
    window.addEventListener("scroll", hide, true);
    return () => window.removeEventListener("scroll", hide, true);
  }, [peeking]);

  const over = (event: ReactPointerEvent<HTMLElement>) => {
    const clue = clueOf(event.target);
    // 从按钮里的图标挪到文字上不算离开。
    if (clue && !clue.contains(event.relatedTarget as Node | null)) setPeek({ id: clue.dataset.insightsClue!, anchor: clue });
  };
  const out = (event: ReactPointerEvent<HTMLElement>) => {
    const clue = clueOf(event.target);
    if (clue && !clue.contains(event.relatedTarget as Node | null)) setPeek(null);
  };
  const focusIn = (event: ReactFocusEvent<HTMLElement>) => {
    const clue = clueOf(event.target);
    if (clue) setPeek({ id: clue.dataset.insightsClue!, anchor: clue });
  };
  const focusOut = (event: ReactFocusEvent<HTMLElement>) => {
    if (clueOf(event.target)) setPeek(null);
  };

  const readingView = current && readingInsight && model.byId.has(current.host) ? <InsightReading key={current.id} insight={readingInsight} model={model} host={model.byId.get(current.host)!} titleRef={title} onOpen={open} onClose={close} onStep={step} onPreview={setPreview} onLeave={leave} /> : null;
  const latest = model.all.map((item) => item.updatedAt ?? "").sort().at(-1);
  const kind = readingInsight ? tr(kindName(readingInsight.kind)) : "";
  const agent = readingInsight
    ? { scope: tr("理解自己 · ${meta.title}", { "meta.title": kind }), title: readingInsight.title, pageId: readingInsight.pageId, summary: readingInsight.verdict, defaultMode: "write" as const, suggestions: [tr("我想补充一段与“${meta.title}”有关的新经历，请更新当前页面及受影响的关联页。", { "meta.title": readingInsight.title }), tr("请结合当前内容和原始证据，指出一个可能遗漏的反例或竞争解释。")] }
    : { scope: tr("理解自己"), title: tr("个人主线、反复循环、现实系统与思维模型"), summary: tr("从当前问题出发，结合已有的长期命题、循环、系统和判断工具。"), defaultMode: "read" as const, suggestions: [tr("结合我的个人主线、反复循环和近期状态，现在最值得理解的一个问题是什么？"), tr("最近发生的事更像哪一种旧模式？请给出证据和竞争解释。"), tr("我有一个新的自我观察，帮我判断它应该补充到哪条路径。")] };
  return <div className="growth-hub understanding-self-page" onPointerOver={over} onPointerOut={out} onFocus={focusIn} onBlur={focusOut}>
    <header className="insights-page-head">
      <div><h1>{tr("理解自己")}</h1><p>{tr("我目前这样理解你，不像就纠正。每一条先给结论，想细看再展开；牵着别的线索，就地接着读。")}</p></div>
      <div className="insights-head-stat"><b>{insightCount(model.all.length)}</b><span>{latest ? tr("条判断 · 最近更新 ${date}", { date: latest.slice(5) }) : tr("条判断")}</span></div>
    </header>
    <div className="insights-legend">{INSIGHT_KINDS.map((item) => <span key={item} className={`insights-kind-${item}`}><KindIcon kind={item} /><b>{tr(kindName(item))}</b>{tr(kindQuestion(item))}</span>)}</div>
    <div className="insights-layout">
      <div className="insights-flow">
        {model.lines.length ? model.lines.map((line, index) => <Chapter key={line.id} line={line} index={index} model={model} reading={current?.host === line.id ? readingView : null} registerHost={registerHost} onOpen={open} />) : <Empty>{tr("还没有形成个人主线。")}</Empty>}
        {model.leftover.length ? <section className="insights-leftover" aria-labelledby="insights-leftover-title">
          <h2 className="insights-caption" id="insights-leftover-title">{tr("没有被主线牵到的")} <span>{tr("${count} 条", { count: model.leftover.length })}</span></h2>
          <div className="insights-leftover-grid">{model.leftover.map((insight, index) => <LeftoverCard key={insight.id} insight={insight} index={index} reading={current?.host === insight.id ? readingView : null} registerHost={registerHost} onOpen={open} />)}</div>
        </section> : null}
      </div>
      <nav className="insights-rail" aria-label={tr("主线索引")}>
        <div className="insights-rail-head">{tr("主线")} <span>{tr("${count} 条", { count: model.lines.length })}</span></div>
        <ol>{model.lines.map((line, index) => <li key={line.id}><button type="button" className="insights-kind-line" onClick={() => jump(line.id)}><span className="insights-rail-no">{String(index + 1).padStart(2, "0")}</span><span className="insights-rail-title">{line.title}</span><SpanBar insight={line} span={model.span} /></button></li>)}</ol>
        <div className="insights-rail-sum">{(["cycle", "system", "model"] as const).map((item) => <div key={item} className={`insights-kind-${item}`}><KindIcon kind={item} />{tr(kindName(item))}<b>{model.ofKind[item].length}</b></div>)}</div>
      </nav>
    </div>
    {peek && peekInsight ? createPortal(<div className="understanding-self-page insights-peek-layer"><InsightPeek insight={peekInsight} anchor={peek.anchor} /></div>, document.body) : null}
    {preview ? <ReadOnlyPageDialog key={preview} pageId={preview} revision={revision} onClose={() => setPreview(null)} /> : null}
    <PageAgentContext context={agent} />
  </div>;
}
