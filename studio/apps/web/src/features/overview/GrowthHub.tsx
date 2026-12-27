import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import type { SectionedPageView, StructuredCard, WikiPage, WikiPageSummary, WikiRun } from "@the-way-here/shared";
import { api } from "../../api";
import { markdownWithoutFrontmatter } from "../../shared/document-model";
import { apiPageHref } from "../../shared/routing";
import { isDemoLibrary, tr, useActiveLibraryId, useDemoLabels, useI18n } from "../../shared/i18n";
import { MarkdownBody } from "../../shared/markdown";
import { useApi } from "../../shared/use-api";
import { PageAgentContext } from "../desktop/InspectorContext";
import { ReadOnlyPageDialog } from "../knowledge/ReadOnlyPageDialog";
import { Empty, Loading } from "../../shared/ui";
import { openContextAgent, type AgentContext } from "../collaboration/model";
import { pageTraces, quoteRequest, useQuoteFocus, type PageTrace } from "../collaboration/quote";
import { undoRevision } from "../collaboration/revision-actions";
import { insightQuote } from "./insights-quote";
import {
  buildInsightModel, INSIGHT_KINDS, insightAtPage, insightClueDetails, insightEvidence, insightFlow, insightGist, insightLineDetails, insightLineRule, insightRule, insightStages, insightSummary, insightTake, kindName, kindQuestion, markSegments, nestedInsights, pageIdFromHref, presentInsightCards, ruleLabel, sourceNote, spanPosition, type Insight, type InsightDetail, type InsightKind, type InsightModel,
} from "./insights-model";

export function GrowthHub({ revision }: { revision: number }) {
  const demo = useDemoLabels();
  const { locale } = useI18n();
  const libraryId = useActiveLibraryId();
  const lines = useApi<StructuredCard[]>("/api/views/cards/personal-lines", revision);
  const cycles = useApi<StructuredCard[]>("/api/views/cards/cycles", revision);
  const systems = useApi<StructuredCard[]>("/api/views/cards/systems", revision);
  const modelCards = useApi<StructuredCard[]>("/api/views/cards/mental-models", revision);
  const legacyModels = useApi<SectionedPageView>("/api/views/mental-models", revision);
  const pages = useApi<WikiPageSummary[]>("/api/pages?sources=false", revision);
  // 演示库的英文小节是另外一份正文，里面的双链由前端按页面索引换成链接；来源页不在上面的索引里，
  // 只在英文演示库下补取一次，证据和挂靠才和中文界面一致。
  const needSourcePages = locale === "en" && isDemoLibrary(libraryId);
  const sourcePages = useApi<WikiPageSummary[]>(needSourcePages ? "/api/pages?sources=true" : "", revision);
  const linkPages = useMemo(() => sourcePages.data && needSourcePages ? [...(pages.data ?? []), ...sourcePages.data] : pages.data, [needSourcePages, pages.data, sourcePages.data]);
  const sources: Array<[InsightKind, typeof lines]> = [["line", lines], ["cycle", cycles], ["system", systems], ["model", modelCards]];
  const failed = sources.find(([, source]) => source.error);
  const loading = pages.loading || legacyModels.loading || (needSourcePages && !sourcePages.data && sourcePages.loading) || sources.some(([, source]) => source.loading);
  const cards = useMemo(() => presentInsightCards({ lines: lines.data, cycles: cycles.data, systems: systems.data, modelCards: modelCards.data, legacyModels: legacyModels.data, pages: linkPages, demo }), [lines.data, cycles.data, systems.data, modelCards.data, legacyModels.data, linkPages, demo]);
  // 卡片只带按「##」切出来的小节。没有小节的页（只有一个标题的模型页、没分小节的循环）要从整页里取正文。
  const whole = useWholePages(cards ? [...cards.line, ...cards.cycle, ...cards.system, ...cards.model].filter((card) => !card.sections.length).map((card) => card.id) : [], revision);
  const model = useMemo(() => {
    if (!cards || !whole) return undefined;
    // 旧库的模型卡片 id 是小节标题，不等于页面地址；会走到这里来补正文的，只有 id 就是页面地址的卡片。
    const fill = <T extends StructuredCard>(card: T): T => {
      const page = whole.get(card.id);
      if (card.sections.length || !page) return card;
      const body = markdownWithoutFrontmatter(demo.englishDocument(page.relativePath, page.markdown, page.outgoingLinks) ?? page.renderedMarkdown).replace(/^\s*#\s+.+(?:\n|$)/, "").trim();
      return { ...card, sections: [{ heading: "", body }] };
    };
    return buildInsightModel({ line: cards.line.map(fill), cycle: cards.cycle.map(fill), system: cards.system.map(fill), model: cards.model.map(fill) }, linkPages);
  }, [cards, whole, linkPages, demo]);
  // 总入口页里的「当前最高判断」是页面顶部那句归纳的首选来源；拿不到时用主线标题连成一句，不挡页面显示。
  const homeId = linkPages?.find((page) => page.category === "home")?.id;
  const home = useApi<WikiPage>(homeId ? apiPageHref(homeId) : "", revision);
  const overview = home.data ? demo.englishDocument(home.data.relativePath, home.data.markdown, home.data.outgoingLinks) ?? home.data.markdown : undefined;
  if (failed) return <Empty>{tr(kindName(failed[0]))}{tr("：")}{tr(failed[1].error ?? "")}</Empty>;
  if (loading || !model) return <Loading label={tr("正在把经历整理成可用的理解路径")} />;
  return <InsightPage model={model} revision={revision} overview={overview} pages={linkPages} />;
}

const noPages = new Map<string, WikiPage>();
type WholePages = { pages: Map<string, WikiPage>; tried: Set<string> };

/** 没小节的页面的整页内容。取过的页一直留着，刷新和新出现这样的页都不清空，否则页面会退回加载态、把正在读的位置冲掉；
 *  只有第一批还没到时返回 undefined。某个页面取失败了就不带它，照常用卡片自带的摘要。 */
function useWholePages(ids: string[], revision: number): Map<string, WikiPage> | undefined {
  const key = ids.join("\n");
  const [loaded, setLoaded] = useState<WholePages>();
  useEffect(() => {
    const wanted = key ? key.split("\n") : [];
    if (!wanted.length) return;
    let active = true;
    const controller = new AbortController();
    void Promise.all(wanted.map((id) => api<WikiPage>(apiPageHref(id), { signal: controller.signal }).then((page) => [id, page] as const).catch(() => null)))
      .then((results) => {
        if (!active) return;
        const fetched = results.filter((item): item is readonly [string, WikiPage] => item !== null);
        setLoaded((prev) => ({ pages: new Map([...prev?.pages ?? [], ...fetched]), tried: new Set([...prev?.tried ?? [], ...wanted]) }));
      });
    return () => { active = false; controller.abort(); };
  }, [key, revision]);
  return useMemo(() => {
    if (!key) return noPages;
    return loaded ? new Map(key.split("\n").flatMap((id) => { const page = loaded.pages.get(id); return page ? [[id, page] as const] : []; })) : undefined;
  }, [loaded, key]);
}

const calm = (): ScrollBehavior => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";

/** 有改写痕迹的页面：取回整页 Markdown，才知道那几句现在还在不在页面上。 */
function useTracePages(ids: string[], revision: number): Map<string, string> {
  const key = ids.join("\n");
  const [loaded, setLoaded] = useState<Map<string, string>>(() => new Map());
  useEffect(() => {
    if (!key) return;
    let active = true;
    const controller = new AbortController();
    void Promise.all(key.split("\n").map((id) => api<WikiPage>(apiPageHref(id), { signal: controller.signal }).then((page) => [id, page.markdown] as const).catch(() => null)))
      .then((results) => {
        if (!active) return;
        const fetched = results.filter((item): item is readonly [string, string] => item !== null);
        if (fetched.length) setLoaded((prev) => new Map([...prev, ...fetched]));
      });
    return () => { active = false; controller.abort(); };
  }, [key, revision]);
  return loaded;
}

const icons: Record<InsightKind, ReactNode> = {
  line: <><circle cx="12" cy="12" r="8.5" /><path d="m8.5 12 2.2 2.2 4.8-5" /></>,
  cycle: <><path d="M17 4h4v4" /><path d="M20 8a8 8 0 0 0-14-2M7 20H3v-4" /><path d="M4 16a8 8 0 0 0 14 2" /></>,
  system: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>,
  model: <><path d="M9.5 3a4 4 0 0 0-3.8 5.2A4 4 0 0 0 5 15v1.5A3.5 3.5 0 0 0 8.5 20h1" /><path d="M14.5 3a4 4 0 0 1 3.8 5.2A4 4 0 0 1 19 15v1.5a3.5 3.5 0 0 1-3.5 3.5h-1M9.5 20h5" /></>,
};

function KindIcon({ kind }: { kind: InsightKind }) {
  return <svg className="insights-kind-icon" viewBox="0 0 24 24" aria-hidden="true">{icons[kind]}</svg>;
}

function KindTag({ kind }: { kind: InsightKind }) {
  return <span className={`insights-tag insights-kind-${kind}`}><KindIcon kind={kind} />{tr(kindName(kind))}</span>;
}

function Chevron({ right = false }: { right?: boolean }) {
  return <svg className={`insights-chevron${right ? " insights-chevron--right" : ""}`} viewBox="0 0 12 12" aria-hidden="true">
    <path d={right ? "M4.5 2.5 8 6 4.5 9.5" : "M2.5 4.5 6 8l3.5-3.5"} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

function Marked({ text }: { text: string }) {
  return <>{markSegments(text).map((segment, index) => segment.mark ? <mark key={index}>{segment.text}</mark> : <Fragment key={index}>{segment.text}</Fragment>)}</>;
}

function SpanBar({ insight, span }: { insight: Insight; span: { from: number; to: number } }) {
  if (!insight.start || !insight.end) return null;
  const from = spanPosition(insight.start, span), to = spanPosition(insight.end, span);
  return <span className="insights-span-years"><em>{insight.start.slice(0, 4)}</em><span className="insights-span-track"><i style={{ left: `${from * 100}%`, width: `${Math.max(1.5, (to - from) * 100)}%` }} /></span><em>{insight.end.slice(0, 4)}</em></span>;
}

/** 正文里的链接不离开这一页：指向判断的就展开到它所在的位置，其余打开只读预览。带修饰键的点击交给浏览器。 */
type LinkHandler = (href: string) => void;

function Prose({ body, className = "", onLink }: { body: string; className?: string; onLink: LinkHandler }) {
  const intercept = (event: ReactMouseEvent<HTMLElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    const anchor = typeof target?.closest === "function" ? target.closest<HTMLAnchorElement>("a[href]") : null;
    const href = anchor?.getAttribute("href") ?? "";
    if (!href.startsWith("/page/")) return;
    event.preventDefault();
    onLink(href);
  };
  return <div className={`insights-md ${className}`} onClickCapture={intercept}><MarkdownBody>{body}</MarkdownBody></div>;
}

const noAncestors: ReadonlySet<string> = new Set();
const noTraces: ReadonlyMap<string, PageTrace> = new Map();

const categoryLabels: Partial<Record<WikiPageSummary["category"], string>> = {
  "life-stages": "阶段", events: "事件", entities: "人物或地点", systems: "现实系统", "personal-lines": "个人主线", cycles: "反复循环", "mental-models": "思维模型", sources: "记录", "relationship-roles": "人与关系",
};

function evidenceWhen(source: { when: string; date: string }, page: WikiPageSummary | undefined): string {
  if (source.when) return source.when;
  if (source.date) return source.date;
  if (page?.start) return page.start.slice(0, 4);
  const label = page ? categoryLabels[page.category] : undefined;
  return label ? tr(label) : "";
}

type Feedback = "like" | "part" | "dislike";
const feedbackChoices: ReadonlyArray<readonly [Feedback, string]> = [["like", "像"], ["part", "有一部分不对"], ["dislike", "不像"]];

type ClueScopeProps = {
  model: InsightModel;
  openClues: ReadonlySet<string>;
  onToggleClue: (key: string) => void;
  onLink: LinkHandler;
  onReveal: (insight: Insight) => void;
};

function TraceBadge({ trace, onUndo, onExplain }: { trace: PageTrace; onUndo: (trace: PageTrace) => void; onExplain: (trace: PageTrace) => void }) {
  return <span className={`insights-trace is-${trace.type}`}>
    {trace.type === "rev" ? tr("已按你的说法修正") : tr("你存疑")}
    {trace.type === "rev" ? <button type="button" onClick={() => onUndo(trace)}>{tr("撤销")}</button> : <><button type="button" onClick={() => onExplain(trace)}>{tr("去说明")}</button><button type="button" onClick={() => onUndo(trace)}>{tr("清除")}</button></>}
  </span>;
}

const ClueGroup = memo(function ClueGroup({ clues, scope, ancestors, model, openClues, onToggleClue, onLink, onReveal }: ClueScopeProps & { clues: Insight[]; scope: string; ancestors: ReadonlySet<string> }) {
  const keyOf = (clue: Insight) => `${scope}:${clue.id}`;
  return <>
    <div className="insights-pull">
      {clues.map((clue) => {
        const key = keyOf(clue), open = openClues.has(key);
        return <button key={clue.id} type="button" className={`insights-clue-btn insights-kind-${clue.kind}${open ? " is-open" : ""}`} data-insights-clue={clue.id} aria-expanded={open} aria-controls={open ? `insight-clue-${key}` : undefined} onClick={() => onToggleClue(key)}>
          <KindTag kind={clue.kind} />
          <span className="insights-clue-btn-title">{clue.title}</span>
          <Chevron right />
        </button>;
      })}
    </div>
    {clues.filter((clue) => openClues.has(keyOf(clue))).map((clue) => {
      const key = keyOf(clue);
      return <div className="insights-nest" key={clue.id} id={`insight-clue-${key}`}>
        <ClueCard insight={clue} scope={key} ancestors={new Set([...ancestors, clue.id])} model={model} openClues={openClues} onToggleClue={onToggleClue} onLink={onLink} onReveal={onReveal} />
      </div>;
    })}
  </>;
});

const ClueCard = memo(function ClueCard({ insight, scope, ancestors, model, openClues, onToggleClue, onLink, onReveal }: ClueScopeProps & { insight: Insight; scope: string; ancestors: ReadonlySet<string> }) {
  const one = insightSummary(insight);
  const flow = insightFlow(insight);
  const rule = insightRule(insight);
  const details = insightClueDetails(insight);
  const nested = nestedInsights(insight, model, ancestors);
  const label = insight.kind === "line" ? "" : ruleLabel(insight.kind);
  const jump = (href: string) => {
    const target = insightAtPage(model, pageIdFromHref(href));
    if (target) onReveal(target); else onLink(href);
  };
  return <section className={`insights-clue insights-kind-${insight.kind}`} aria-label={insight.title}>
    <KindTag kind={insight.kind} />
    <h4 className="insights-clue-title">{insight.title}</h4>
    {one ? <p className="insights-clue-one">{one}</p> : null}
    {flow.length > 1 ? <div className="insights-flow">
      {flow.map((step, index) => <Fragment key={index}>{index ? <i aria-hidden="true">→</i> : null}<span>{step}</span></Fragment>)}
    </div> : null}
    {rule ? <div className="insights-clue-rule"><b>{label}</b><Prose body={rule.body} onLink={jump} /></div> : null}
    {details.length ? <details className="insights-more">
      <summary>{tr("更多细节")}<Chevron /></summary>
      <div className="insights-more-body">
        {details.map((item, index) => <section key={`${item.heading}-${index}`}>
          {item.heading ? <h5>{item.heading}</h5> : null}
          <Prose body={item.body} onLink={jump} />
        </section>)}
      </div>
    </details> : null}
    {nested.length ? <div className="insights-subclues">
      <div className="insights-pull-label">{tr("接着往里读")}</div>
      <ClueGroup clues={nested} scope={scope} ancestors={ancestors} model={model} openClues={openClues} onToggleClue={onToggleClue} onLink={onLink} onReveal={onReveal} />
    </div> : null}
  </section>;
});

function DetailList({ details, onLink }: { details: InsightDetail[]; onLink: LinkHandler }) {
  return <>{details.map((item, index) => <section key={`${item.heading}-${index}`}>
    {item.heading ? <h5>{item.heading}</h5> : null}
    <Prose body={item.body} onLink={onLink} />
  </section>)}</>;
}

const LineCard = memo(function LineCard({ line, index, model, open, clues, next, feedback, pagesById, openClues, onToggleLine, onToggleClue, onLink, onReveal, onFeedback, onNext, registerSection, focusKey, traceMap, onAsk, onTraceUndo, onTraceExplain }: {
  line: Insight; index: number; model: InsightModel; open: boolean; clues: Insight[]; next?: Insight; feedback?: Feedback;
  pagesById: Map<string, WikiPageSummary>; openClues: ReadonlySet<string>; onToggleLine: (id: string) => void; onToggleClue: (key: string) => void;
  onLink: LinkHandler; onReveal: (insight: Insight) => void; onFeedback: (line: Insight, choice: Feedback) => void; onNext: (index: number) => void;
  registerSection: (key: string, node: HTMLElement | null) => void;
  focusKey?: string; traceMap: ReadonlyMap<string, PageTrace>;
  onAsk: (line: Insight) => void; onTraceUndo: (trace: PageTrace) => void; onTraceExplain: (trace: PageTrace) => void;
}) {
  const ref = useCallback((node: HTMLElement | null) => registerSection(`line-${line.id}`, node), [line.id, registerSection]);
  const take = insightTake(line);
  const stages = insightStages(line);
  const details = insightLineDetails(line);
  const rule = insightLineRule(line, clues);
  const evidence = insightEvidence(line);
  const bodyId = `insight-line-body-${line.id}`;
  const traceFor = (key: string) => {
    const trace = traceMap.get(key);
    return trace ? <TraceBadge trace={trace} onUndo={onTraceUndo} onExplain={onTraceExplain} /> : null;
  };
  const jump = (href: string) => {
    const target = insightAtPage(model, pageIdFromHref(href));
    if (target) onReveal(target); else onLink(href);
  };
  return <article className={`insights-line insights-kind-line${open ? " is-open" : ""}`} id={`insight-line-${line.id}`} ref={ref}>
    <div className="insights-line-head">
      <div className="insights-line-meta">
        <span className="insights-line-no">{String(index + 1).padStart(2, "0")}</span>
        <KindTag kind="line" />
        <SpanBar insight={line} span={model.span} />
      </div>
      <h2 className="insights-line-title">
        <button type="button" className="insights-line-open" aria-expanded={open} aria-controls={open ? bodyId : undefined} onClick={() => onToggleLine(line.id)}>{line.title}</button>
      </h2>
      <p className={`insights-line-take${focusKey === "take" ? " is-quote-focus" : ""}`} data-quote-key="take"><Marked text={take} />{traceFor("take")}</p>
      <div className="insights-line-hint">
        <span className="insights-line-toggle">{open ? tr("收起") : tr("展开来龙去脉")}<Chevron /></span>
        <span className="insights-dots" aria-hidden="true">{clues.map((clue) => <i key={clue.id} className={`insights-dot insights-kind-${clue.kind}`} />)}</span>
        <span>{tr("牵着 ${clues} 条线索 · ${evidence} 条依据", { clues: clues.length, evidence: evidence.length })}</span>
        {traceMap.size ? <span className="insights-notes-count">{tr("批注 ${count}", { count: traceMap.size })}</span> : null}
      </div>
      <button type="button" className="insights-ask" onClick={() => onAsk(line)} aria-label={tr("和 Agent 聊聊这条主线")}>
        <svg className="insights-ask-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 1.2 4.1L17 9l-3.8 1.9L12 15l-1.2-4.1L7 9l3.8-1.9L12 3Z" /><path d="m18.5 15 .7 2.3 2.3.7-2.3.7-.7 2.3-.7-2.3-2.3-.7 2.3-.7.7-2.3Z" /></svg>
        {tr("聊聊这条")}
      </button>
    </div>
    {open ? <div className="insights-line-body" id={bodyId}>
      {stages.length ? <section className="insights-line-block">
        <h3 className="insights-block-label">{tr("它是怎么走过来的")}</h3>
        <ol className="insights-steps">
          {stages.map((stage, at) => <li key={at} data-quote-key={`stage-${at}`} className={focusKey === `stage-${at}` ? "is-quote-focus" : ""}><b>{stage.label}</b><span>{stage.text}</span>{traceFor(`stage-${at}`)}</li>)}
        </ol>
      </section> : null}
      {rule ? <section className="insights-line-block">
        <div className={`insights-rule${focusKey === "rule" ? " is-quote-focus" : ""}`} data-quote-key="rule">
          <div className="insights-rule-title">{tr("所以，现在的做法")}</div>
          <Prose body={rule.body} onLink={jump} />
          {traceFor("rule")}
        </div>
      </section> : null}
      {clues.length ? <section className="insights-line-block">
        <div className="insights-block-label insights-block-label--row"><span>{tr("它牵着这些线索")}</span><small>{tr("点开，在这里往里读")}</small></div>
        <ClueGroup clues={clues} scope={line.id} ancestors={noAncestors} model={model} openClues={openClues} onToggleClue={onToggleClue} onLink={jump} onReveal={onReveal} />
      </section> : null}
      {details.length ? <section className="insights-line-block">
        <details className="insights-more">
          <summary>{tr("更多细节")}<Chevron /></summary>
          <div className="insights-more-body"><DetailList details={details} onLink={jump} /></div>
        </details>
      </section> : null}
      {evidence.length ? <section className="insights-line-block">
        <details className="insights-more insights-evidence">
          <summary>{tr("依据 · ${count} 条", { count: evidence.length })}<Chevron /></summary>
          <ul className="insights-ev">
            {evidence.map((source) => {
              const note = sourceNote(line, source);
              const when = evidenceWhen(source, pagesById.get(source.id));
              return <li key={source.id}>
                <button type="button" className="insights-ev-item" onClick={() => onLink(`/page/${source.id.split("/").map(encodeURIComponent).join("/")}`)}>
                  <b>{when}</b>
                  <span><strong>{source.label}</strong>{note ? <small>{note}</small> : null}</span>
                </button>
              </li>;
            })}
          </ul>
        </details>
      </section> : null}
      <footer className="insights-line-foot">
        <div className="insights-feedback">
          <span>{tr("这一条像你吗？")}</span>
          {feedbackChoices.map(([choice, label]) => <button key={choice} type="button" aria-pressed={feedback === choice} className={feedback === choice ? "is-on" : ""} onClick={() => onFeedback(line, choice)}>{tr(label)}</button>)}
        </div>
        {next ? <button type="button" className="insights-next" onClick={() => onNext(index)}>{tr("下一条：${title} ↓", { title: next.title })}</button>
          : <span className="insights-next-end">{tr("已经读完 ${count} 条主线", { count: model.lines.length })}</span>}
      </footer>
    </div> : null}
  </article>;
});

function InsightPage({ model, revision, overview, pages }: { model: InsightModel; revision: number; overview?: string; pages?: WikiPageSummary[] }) {
  const [openLines, setOpenLines] = useState<ReadonlySet<string>>(() => new Set());
  const [read, setRead] = useState<ReadonlySet<string>>(() => new Set());
  const [openClues, setOpenClues] = useState<ReadonlySet<string>>(() => new Set());
  const [feedback, setFeedback] = useState<Record<string, Feedback>>({});
  const [preview, setPreview] = useState<string | null>(null);
  const [active, setActive] = useState("gist");
  const [pendingReveal, setPendingReveal] = useState<{ id: string; nonce: number } | null>(null);
  const [pendingScroll, setPendingScroll] = useState<{ key: string; nonce: number } | null>(null);
  const sections = useRef(new Map<string, HTMLElement>());
  const rootRef = useRef<HTMLDivElement>(null);
  const pagesById = useMemo(() => new Map((pages ?? []).map((page) => [page.id, page] as const)), [pages]);
  const runs = useApi<WikiRun[]>("/api/runs", revision);
  const quotesByLine = useMemo(() => new Map(model.lines.map((line) => [line.id, insightQuote(line, model)] as const)), [model]);
  const pageIds = useMemo(() => [...new Set(model.all.map((item) => item.pageId))], [model]);
  const quoteFocus = useQuoteFocus(pageIds);
  const focusLine = quoteFocus ? model.lines.find((line) => line.pageId === quoteFocus.pageId) : undefined;
  const readLine = model.lines.find((line) => active === `line-${line.id}`);
  const revisionRuns = useMemo(() => (runs.data ?? []).filter((run) => run.outputTarget?.kind === "page-revision" && run.result?.revision && (run.result.revision.decision === "adopted" || run.result.revision.decision === "kept")), [runs.data]);
  const revisionPageIds = useMemo(() => [...new Set(revisionRuns.flatMap((run) => [run.outputTarget?.kind === "page-revision" ? [run.outputTarget.pageId] : [], (run.contextQuote?.segments ?? []).flatMap((segment) => segment.pageId ? [segment.pageId] : [])]).flat())], [revisionRuns]);
  const traceMarkdown = useTracePages(revisionPageIds, revision);
  const traceMaps = useMemo(() => {
    const result = new Map<string, Map<string, PageTrace>>();
    for (const line of model.lines) {
      const quote = quotesByLine.get(line.id);
      const elsewhere = (quote?.segments ?? []).flatMap((segment) => segment.pageId && segment.pageId !== line.pageId ? [traceMarkdown.get(segment.pageId)].filter((value): value is string => Boolean(value)) : []);
      const byKey = new Map<string, PageTrace>();
      for (const trace of pageTraces(runs.data, line.pageId, traceMarkdown.get(line.pageId), quote?.segments, elsewhere)) {
        if (trace.key) byKey.set(trace.key, trace);
      }
      result.set(line.id, byKey);
    }
    return result;
  }, [model.lines, quotesByLine, runs.data, traceMarkdown]);
  const allTraces = useMemo(() => model.lines.flatMap((line) => [...(traceMaps.get(line.id)?.values() ?? [])].map((trace) => ({ trace, line }))), [model.lines, traceMaps]);
  const [traceNotice, setTraceNotice] = useState("");
  const [pendingQuoteScroll, setPendingQuoteScroll] = useState<{ lineId: string; key: string; nonce: number } | null>(null);
  const gist = insightGist(overview, model.lines);
  const total = model.all.length;
  const latest = model.all.map((item) => item.updatedAt ?? "").sort().at(-1);

  const registerSection = useCallback((key: string, node: HTMLElement | null) => {
    if (node) sections.current.set(key, node);
    else sections.current.delete(key);
  }, []);
  const registerGist = useCallback((node: HTMLElement | null) => registerSection("gist", node), [registerSection]);
  const scrollTo = useCallback((key: string, block: ScrollLogicalPosition = "start") => {
    sections.current.get(key)?.scrollIntoView({ block, behavior: calm() });
  }, []);

  const toggleLine = useCallback((id: string) => {
    setOpenLines((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    setRead((prev) => prev.has(id) ? prev : new Set(prev).add(id));
  }, []);
  const toggleClue = useCallback((key: string) => {
    setOpenClues((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }, []);
  const openLine = useCallback((id: string) => {
    setOpenLines((prev) => prev.has(id) ? prev : new Set(prev).add(id));
    setRead((prev) => prev.has(id) ? prev : new Set(prev).add(id));
  }, []);
  const reveal = useCallback((insight: Insight) => {
    if (insight.kind === "line") {
      openLine(insight.id);
      scrollTo(`line-${insight.id}`);
      return;
    }
    const host = model.hostOf.get(insight.id);
    if (host) {
      openLine(host);
      setOpenClues((prev) => prev.has(`${host}:${insight.id}`) ? prev : new Set(prev).add(`${host}:${insight.id}`));
      setPendingReveal({ id: `insight-clue-${host}:${insight.id}`, nonce: Date.now() });
    } else {
      setOpenClues((prev) => prev.has(`leftover:${insight.id}`) ? prev : new Set(prev).add(`leftover:${insight.id}`));
      setPendingReveal({ id: `insight-clue-leftover:${insight.id}`, nonce: Date.now() });
    }
  }, [model, openLine, scrollTo]);
  const handleLink = useCallback((href: string) => {
    const pageId = pageIdFromHref(href);
    const target = insightAtPage(model, pageId);
    if (target) reveal(target); else setPreview(pageId);
  }, [model, reveal]);
  const chooseFeedback = useCallback((line: Insight, choice: Feedback) => {
    setFeedback((prev) => ({ ...prev, [line.id]: choice }));
    if (choice !== "like") {
      const quote = quotesByLine.get(line.id);
      if (quote) openContextAgent(quoteRequest(quote, { intent: "fix" }));
      else openContextAgent({ prompt: tr("我觉得关于“${title}”的理解不完全符合我。请先让我说明哪里不准确，再一起找反例。", { title: line.title }), mode: "write" });
    }
  }, [quotesByLine]);
  const askLine = useCallback((line: Insight) => {
    const quote = quotesByLine.get(line.id);
    if (quote) openContextAgent(quoteRequest(quote, { intent: "chat" }));
  }, [quotesByLine]);
  const explainTrace = useCallback((line: Insight, trace: PageTrace) => {
    const quote = quotesByLine.get(line.id);
    if (quote) openContextAgent(quoteRequest(quote, { intent: "fix", focusKey: trace.key }));
  }, [quotesByLine]);
  const undo = useCallback(async (trace: PageTrace) => {
    setTraceNotice("");
    try {
      const result = await undoRevision(trace.run);
      if (result.failed.length) setTraceNotice(tr("页面上的原文已经变了，这次修改没能撤回。"));
    } catch {
      setTraceNotice(tr("没能撤回这次修改，请稍后重试。"));
    }
  }, []);
  const goToTrace = useCallback((lineId: string, trace: PageTrace) => {
    openLine(lineId);
    if (trace.key) setPendingQuoteScroll({ lineId, key: trace.key, nonce: Date.now() });
  }, [openLine]);

  useEffect(() => {
    if (!quoteFocus?.key) return;
    const line = model.lines.find((item) => item.pageId === quoteFocus.pageId);
    if (!line) return;
    openLine(line.id);
    const segment = quotesByLine.get(line.id)?.segments.find((item) => item.key === quoteFocus.key);
    if (segment?.pageId) {
      const clue = (model.lineClues.get(line.id) ?? []).find((item) => item.pageId === segment.pageId);
      if (clue) setOpenClues((prev) => prev.has(`${line.id}:${clue.id}`) ? prev : new Set(prev).add(`${line.id}:${clue.id}`));
    }
    setPendingQuoteScroll({ lineId: line.id, key: quoteFocus.key, nonce: Date.now() });
  }, [quoteFocus?.pageId, quoteFocus?.key, model.lines, model.lineClues, quotesByLine, openLine]);

  useEffect(() => {
    if (!pendingQuoteScroll) return;
    const line = sections.current.get(`line-${pendingQuoteScroll.lineId}`);
    const target = line?.querySelector?.(`[data-quote-key="${pendingQuoteScroll.key}"]`);
    target?.scrollIntoView({ block: "center", behavior: calm() });
    setPendingQuoteScroll(null);
  }, [pendingQuoteScroll, openLines, openClues]);

  useEffect(() => {
    if (!pendingReveal) return;
    document.getElementById(pendingReveal.id)?.scrollIntoView({ block: "nearest", behavior: calm() });
    setPendingReveal(null);
  }, [pendingReveal]);

  // 展开主线会改变页面高度，等这一帧渲染完再滚到它，落点才是展开后的位置。
  useEffect(() => {
    if (!pendingScroll) return;
    sections.current.get(pendingScroll.key)?.scrollIntoView({ block: "start", behavior: calm() });
    setPendingScroll(null);
  }, [pendingScroll]);

  const allOpen = model.lines.length > 0 && model.lines.every((line) => openLines.has(line.id));
  const toggleAll = () => {
    if (allOpen) {
      setOpenLines(new Set());
    } else {
      const ids = model.lines.map((line) => line.id);
      setOpenLines(new Set(ids));
      setRead((prev) => new Set([...prev, ...ids]));
    }
  };
  const startFirst = () => {
    const first = model.lines[0];
    if (!first) return;
    openLine(first.id);
    setPendingScroll({ key: `line-${first.id}`, nonce: Date.now() });
  };
  const goNext = (index: number) => {
    const next = model.lines[index + 1];
    if (!next) return;
    openLine(next.id);
    setPendingScroll({ key: `line-${next.id}`, nonce: Date.now() });
  };
  const jump = (key: string) => {
    setActive(key);
    scrollTo(key);
  };

  useEffect(() => {
    const root: HTMLElement | Window = rootRef.current?.closest<HTMLElement>(".main-area") ?? window;
    const container = root === window ? null : root as HTMLElement;
    const spy = () => {
      const offset = 140;
      const top = container ? container.getBoundingClientRect().top : 0;
      let current = "gist";
      for (const key of ["gist", ...model.lines.map((line) => `line-${line.id}`)]) {
        const element = sections.current.get(key);
        if (element && element.getBoundingClientRect().top - top <= offset) current = key;
      }
      setActive(current);
    };
    spy();
    root.addEventListener("scroll", spy, { passive: true });
    return () => root.removeEventListener("scroll", spy);
  }, [model.lines]);

  const context: AgentContext = {
    scope: tr("理解自己"),
    title: tr("个人主线、反复循环、现实系统与思维模型"),
    summary: tr("从当前问题出发，结合已有的长期命题、循环、系统和判断工具。"),
    defaultMode: "read",
    focus: readLine ? quotesByLine.get(readLine.id) : undefined,
    suggestions: [
      tr("结合我的个人主线、反复循环和近期状态，现在最值得理解的一个问题是什么？"),
      tr("最近发生的事更像哪一种旧模式？请给出证据和竞争解释。"),
      tr("我有一个新的自我观察，帮我判断它应该补充到哪条路径。"),
    ],
  };
  return <div className="growth-hub understanding-self-page insights-page" ref={rootRef}>
    <header className="insights-head">
      <p className="insights-kicker">{latest ? tr("已有理解 · ${count} 条判断 · 最近更新 ${date}", { count: total, date: latest.slice(5) }) : tr("已有理解 · ${count} 条判断", { count: total })}</p>
      <h1>{tr("理解自己")}</h1>
      <p className="insights-sub">{tr("我目前这样理解你。不像，就直接纠正。")}</p>
      <div className="insights-depth" aria-label={tr("阅读层次")}>
        <span><em>1</em>{tr("一句话结论")}</span><i aria-hidden="true">→</i>
        <span><em>2</em>{tr("来龙去脉")}</span><i aria-hidden="true">→</i>
        <span><em>3</em>{tr("牵着的线索与依据")}</span>
      </div>
    </header>
    <div className="insights-layout">
      <main className="insights-main">
        <section className="insights-gist" id="insight-gist" ref={registerGist} aria-labelledby="insights-gist-label">
          <div className="insights-gist-meta"><span id="insights-gist-label">{tr("先读这一句 · 30 秒")}</span><span>{tr("由 ${count} 条判断归纳", { count: total })}</span></div>
          <p><Marked text={gist} /></p>
          {model.lines.length ? <div className="insights-gist-go">
            <button type="button" className="insights-btn-primary" onClick={startFirst}>{tr("从第一条开始读")}</button>
            <span>{tr("想知道为什么，就点开下面的主线")}</span>
          </div> : null}
        </section>
        <div className="insights-section-head">
          <h2>{tr("${count} 条主线", { count: model.lines.length })}<small>{tr("${total} 条判断里的骨架，其余 ${rest} 条挂在主线下面", { total, rest: Math.max(0, total - model.lines.length) })}</small></h2>
          {model.lines.length ? <button type="button" className="insights-link" onClick={toggleAll}>{allOpen ? tr("全部收起") : tr("全部展开")}</button> : null}
        </div>
        {model.lines.length ? model.lines.map((line, index) => <LineCard key={line.id} line={line} index={index} model={model} open={openLines.has(line.id)} clues={model.lineClues.get(line.id) ?? []} next={model.lines[index + 1]} feedback={feedback[line.id]} pagesById={pagesById} openClues={openClues} onToggleLine={toggleLine} onToggleClue={toggleClue} onLink={handleLink} onReveal={reveal} onFeedback={chooseFeedback} onNext={goNext} registerSection={registerSection} focusKey={focusLine?.id === line.id ? quoteFocus?.key : undefined} traceMap={traceMaps.get(line.id) ?? noTraces} onAsk={askLine} onTraceUndo={undo} onTraceExplain={(trace) => explainTrace(line, trace)} />) : <Empty>{tr("还没有形成个人主线。")}</Empty>}
        {model.leftover.length ? <section className="insights-leftover" aria-labelledby="insights-leftover-title">
          <div className="insights-section-head">
            <h2 id="insights-leftover-title">{tr("没有被主线牵到的")}<small>{tr("${count} 条", { count: model.leftover.length })}</small></h2>
          </div>
          <ClueGroup clues={model.leftover} scope="leftover" ancestors={noAncestors} model={model} openClues={openClues} onToggleClue={toggleClue} onLink={handleLink} onReveal={reveal} />
        </section> : null}
      </main>
      <aside className="insights-rail">
        <nav className="insights-panel insights-toc" aria-label={tr("本页目录")}>
          <h2>{tr("本页目录")}</h2>
          <ol>
            <li><button type="button" className={active === "gist" ? "is-current" : ""} aria-current={active === "gist" ? "location" : undefined} onClick={() => jump("gist")}><span className="insights-toc-no">·</span><span className="insights-toc-title">{tr("一句话结论")}</span></button></li>
            {model.lines.map((line, index) => {
              const key = `line-${line.id}`;
              return <li key={line.id}><button type="button" className={active === key ? "is-current" : ""} aria-current={active === key ? "location" : undefined} onClick={() => jump(key)}>
                <span className="insights-toc-no">{String(index + 1).padStart(2, "0")}</span>
                <span className="insights-toc-title">{line.title}{read.has(line.id) ? <i className="insights-read-dot" aria-hidden="true" /> : null}</span>
              </button></li>;
            })}
          </ol>
          <div className="insights-prog" aria-hidden="true"><b style={{ width: `${model.lines.length ? read.size / model.lines.length * 100 : 0}%` }} /></div>
          <p className="insights-prog-t">{tr("已读 ${done} / ${total} 条主线", { done: read.size, total: model.lines.length })}</p>
        </nav>
        <section className="insights-panel insights-legend-panel" aria-labelledby="insights-legend-title">
          <h2 id="insights-legend-title">{tr("四种线索")}</h2>
          <ul className="insights-legend">
            {INSIGHT_KINDS.map((kind) => <li key={kind} className={`insights-kind-${kind}`}>
              <span className="insights-tag"><KindIcon kind={kind} />{tr(kindName(kind))}</span>
              <p>{tr(kindQuestion(kind))}</p>
            </li>)}
          </ul>
        </section>
        {allTraces.length ? <section className="insights-panel insights-annos" aria-labelledby="insights-annos-title">
          <h2 id="insights-annos-title">{tr("我的批注")}<span>{tr("${count} 条", { count: allTraces.length })}</span></h2>
          <div className="insights-anno-list">
            {allTraces.map(({ trace, line }) => <button type="button" key={`${trace.runId}:${trace.key || trace.line || ""}`} onClick={() => goToTrace(line.id, trace)}>
              <i className={`insights-anno-dot is-${trace.type}`} aria-hidden="true" />
              <span><em>{trace.type === "rev" ? tr("已修正") : tr("存疑")}</em>{line.title}：{trace.excerpt}</span>
            </button>)}
          </div>
          {traceNotice ? <p className="insights-anno-notice" role="status">{traceNotice}</p> : null}
        </section> : null}
      </aside>
    </div>
    {preview ? <ReadOnlyPageDialog key={preview} pageId={preview} revision={revision} onClose={() => setPreview(null)} /> : null}
    <PageAgentContext context={context} />
  </div>;
}
