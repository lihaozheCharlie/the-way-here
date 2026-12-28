import { useEffect, useMemo, useRef } from "react";
import { Link } from "react-router-dom";
import type { KnowledgeOverviewView, OverviewEvidenceRef, OverviewItem, OverviewStage, WikiPage } from "@the-way-here/shared";
import { apiPageHref, pageHref } from "../../shared/routing";
import { useApi } from "../../shared/use-api";
import { MarkdownBody } from "../../shared/markdown";
import { Icon, Loading } from "../../shared/ui";
import { useDemoLabels, useI18n } from "../../shared/i18n";
import { openContextAgent } from "../collaboration/model";

export type SheetEntry =
  | { kind: "item"; itemId: string }
  | { kind: "page"; pageId: string; title: string }
  | { kind: "stage"; stageId: string }
  | { kind: "map" };

export type SheetFeedback = "like" | "part" | "dislike";

export type MapGroup = {
  label: string;
  description: string;
  entries: Array<{ label: string; count: number; to: string }>;
};

type ItemDisplay = { title: string; short: string; summary: string };
type StageDisplay = { title: string; short: string; range: string; summary: string };

type SheetProps = {
  revision: number;
  overview: KnowledgeOverviewView;
  stack: SheetEntry[];
  wide: boolean;
  visited: string[];
  feedback: Record<string, SheetFeedback>;
  mapGroups: MapGroup[];
  kindLabel: (kind: OverviewItem["kind"]) => string;
  displayItem: (item: OverviewItem) => ItemDisplay;
  displayStage: (stage: OverviewStage) => StageDisplay;
  onFeedback: (itemId: string, choice: SheetFeedback) => void;
  onBack: () => void;
  onClose: () => void;
  onToggleWide: () => void;
  onOpen: (entry: SheetEntry) => void;
};

function dateSpan(item: OverviewItem): string {
  const from = item.start?.slice(0, 10);
  const to = item.end?.slice(0, 10);
  if (from && to && from !== to) return `${from} — ${to}`;
  return from || to || item.latestDate || "";
}

function evidenceTitle(ref: OverviewEvidenceRef): string {
  return ref.title.replace(/^\d{4}[-./]\d{1,2}(?:[-./]\d{1,2})?\s*/, "").trim() || ref.title;
}

function ExpandIcon({ shrink }: { shrink: boolean }) {
  return <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {shrink ? <><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" /></> : <><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" /></>}
  </svg>;
}

function SheetPageContent({ pageId, revision, onPageLink }: { pageId: string; revision: number; onPageLink: (pageId: string) => void }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const { data: page, loading, error } = useApi<WikiPage>(apiPageHref(pageId), revision);
  if (loading) return <Loading label={t("正在读取原文")} />;
  if (error || !page) return <p className="overview-sheet-note" role={error ? "alert" : undefined}>{error ? t(error) : t("正文暂时读不出来")}</p>;
  const markdown = demo.englishDocument(page.relativePath, page.markdown, page.outgoingLinks) ?? page.renderedMarkdown;
  return <div className="overview-sheet-prose" onClickCapture={(event) => {
    const anchor = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
    const href = anchor?.getAttribute("href") ?? "";
    if (!href.startsWith("/page/")) return;
    event.preventDefault();
    event.stopPropagation();
    const id = href.slice("/page/".length).split("#")[0]!.split("/").map((segment) => {
      try { return decodeURIComponent(segment); } catch { return segment; }
    }).join("/");
    if (id) onPageLink(id);
  }}><MarkdownBody headingPrefix={`overview-${page.id.replace(/[^\w\u4e00-\u9fff]+/g, "-")}`}>{markdown}</MarkdownBody></div>;
}

function ItemSheet({ item, overview, revision, feedback, visited, displayItem, displayStage, kindLabel, onFeedback, onOpen, onClose }: {
  item: OverviewItem; overview: KnowledgeOverviewView; revision: number; feedback?: SheetFeedback; visited: string[];
  displayItem: (item: OverviewItem) => ItemDisplay; displayStage: (stage: OverviewStage) => StageDisplay;
  kindLabel: (kind: OverviewItem["kind"]) => string; onFeedback: (itemId: string, choice: SheetFeedback) => void;
  onOpen: (entry: SheetEntry) => void; onClose: () => void;
}) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const shown = displayItem(item);
  const stage = overview.stages.find((candidate) => candidate.id === item.stageId);
  const stageShown = stage ? displayStage(stage) : undefined;
  const related = item.relatedIds.map((id) => overview.items.find((candidate) => candidate.id === id)).filter((candidate): candidate is OverviewItem => Boolean(candidate));
  const trail = visited.map((id) => overview.items.find((candidate) => candidate.id === id)).filter((candidate): candidate is OverviewItem => Boolean(candidate)).slice(-5);
  const openRef = (ref: OverviewEvidenceRef) => {
    if (!ref.id) return;
    const target = overview.items.find((candidate) => candidate.pageId === ref.id);
    if (target) onOpen({ kind: "item", itemId: target.id });
    else onOpen({ kind: "page", pageId: ref.id, title: ref.title });
  };
  const startChat = () => {
    openContextAgent({
      mode: "read",
      contextOverride: {
        scope: t("已有理解"),
        title: shown.title,
        pageId: item.pageId,
        summary: item.summary,
        defaultMode: "read",
        suggestions: [t("这一条哪里像我，哪里不像？"), t("结合最近的生活记录，这条理解需要怎么修正？")],
      },
    });
  };
  const isAsk = item.kind === "ask";
  return <>
    <div className="overview-sheet-scroll" key={item.id}>
      <div className="overview-sheet-grid">
        <div>
          <div className="overview-sheet-meta">
            <span className={`overview-kind-tag is-kind-${item.kind}`}>{kindLabel(item.kind)}</span>
            {item.latestDate ? <time dateTime={item.latestDate}>{dateSpan(item)}</time> : null}
            <span className="overview-sheet-weight">{t("分量 ${weight}", { weight: item.weight })}</span>
          </div>
          <h2 className="overview-sheet-title" tabIndex={-1}>{shown.title}</h2>
          <div className="overview-sheet-mine">
            <b>{isAsk ? t("这个问题还没有答案") : t("我怎么读这一条")}</b>
            <p>{isAsk ? item.ask?.question || shown.summary : shown.summary}</p>
          </div>
          {isAsk && item.ask ? <dl className="overview-sheet-facts">
            {item.ask.currentUnderstanding ? <div><dt>{t("当前理解")}</dt><dd>{item.ask.currentUnderstanding}</dd></div> : null}
            {item.ask.reason ? <div><dt>{t("为什么现在")}</dt><dd>{item.ask.reason}</dd></div> : null}
            {item.ask.unknown ? <div><dt>{t("仍然未知")}</dt><dd>{item.ask.unknown}</dd></div> : null}
          </dl> : null}
          {item.pageId ? <>
            <div className="overview-sheet-divider"><span>{t("知识库原文")}</span></div>
            <SheetPageContent pageId={item.pageId} revision={revision} onPageLink={(pageId) => {
              const target = overview.items.find((candidate) => candidate.pageId === pageId);
              if (target) onOpen({ kind: "item", itemId: target.id });
              else onOpen({ kind: "page", pageId, title: pageId.split("/").at(-1) || pageId });
            }} />
          </> : null}
          {item.evidence.length ? <section className="overview-sheet-block" aria-label={t("依据")}>
            <h3>{t("依据")} <em>{item.evidence.length < item.evidenceCount ? `${item.evidence.length} / ${item.evidenceCount}` : item.evidenceCount}</em></h3>
            <div className="overview-sheet-evidence">
              {item.evidence.map((ref, index) => ref.id
                ? <button key={`${ref.id}-${index}`} type="button" onClick={() => openRef(ref)}><time>{ref.date || t("记录")}</time><span>{demo.title(evidenceTitle(ref))}</span></button>
                : <div key={`${ref.title}-${index}`} className="is-ghost"><time>{ref.date || t("记录")}</time><span>{demo.title(evidenceTitle(ref))}</span></div>)}
            </div>
          </section> : null}
          {related.length ? <section className="overview-sheet-block" aria-label={t("和它相连的理解")}>
            <h3>{t("和它相连的理解")} <em>{related.length}</em></h3>
            <div className="overview-sheet-chips">
              {related.map((target) => {
                const targetShown = displayItem(target);
                return <button key={target.id} type="button" className={`overview-chip is-kind-${target.kind}`} onClick={() => onOpen({ kind: "item", itemId: target.id })}>{targetShown.short || targetShown.title}</button>;
              })}
            </div>
          </section> : null}
          <section className="overview-sheet-block" aria-label={t("它在知识库里的位置")}>
            <h3>{t("它在知识库里的位置")}</h3>
            <div className="overview-location">
              {item.relativePath ? <div className="overview-location-path">{demo.path(item.relativePath).replace(/^vault\/[^/]+\//, "")}</div> : null}
              <div className="overview-location-row"><span>{kindLabel(item.kind)}</span>{stageShown ? <button type="button" onClick={() => stage ? onOpen({ kind: "stage", stageId: stage.id }) : undefined}>{stageShown.short}</button> : null}</div>
              {item.pageId ? <Link className="overview-location-open" to={pageHref(item.pageId)} onClick={onClose}>{t("在完整阅读页打开")}</Link> : null}
            </div>
          </section>
        </div>
        <aside className="overview-sheet-aside" aria-hidden="false">
          <div className="overview-sheet-aside-card">
            <h3>{t("这一条怎么选上路的")}</h3>
            <ul>
              <li><span>{t("依据")}</span><b>{item.weightParts.evidence}</b></li>
              <li><span>{t("最近更新")}</span><b>{item.weightParts.recent}</b></li>
              <li><span>{t("跨了几段")}</span><b>{item.weightParts.span}</b></li>
              <li><span>{t("被引用")}</span><b>{Math.round(item.weightParts.links)}</b></li>
              {item.weightParts.importance ? <li><span>{t("重要度")}</span><b>{item.weightParts.importance}</b></li> : null}
            </ul>
            <p>{t("加起来是分量 ${weight}。分量越高，越容易留在常规与精选里。", { weight: item.weight })}</p>
          </div>
        </aside>
      </div>
    </div>
    {trail.length ? <div className="overview-trail"><span>{t("这次读过")}</span>{trail.map((entry) => <button key={entry.id} type="button" onClick={() => onOpen({ kind: "item", itemId: entry.id })} title={displayItem(entry).title}>{displayItem(entry).short}</button>)}</div> : null}
    <footer className="overview-sheet-foot">
      {!isAsk ? <>
        <span className="overview-feedback-label">{t("这一条像你吗？")}</span>
        <button type="button" className={`overview-pill${feedback === "like" ? " is-on" : ""}`} aria-pressed={feedback === "like"} onClick={() => onFeedback(item.id, "like")}>{t("像")}</button>
        <button type="button" className={`overview-pill${feedback === "part" ? " is-on" : ""}`} aria-pressed={feedback === "part"} onClick={() => onFeedback(item.id, "part")}>{t("有一部分不对")}</button>
        <button type="button" className={`overview-pill${feedback === "dislike" ? " is-on" : ""}`} aria-pressed={feedback === "dislike"} onClick={() => onFeedback(item.id, "dislike")}>{t("不像")}</button>
      </> : <span className="overview-feedback-label">{t("这个问题还在等你回答。")}</span>}
      <span className="overview-sheet-spacer" />
      <button type="button" className="overview-pill overview-pill-chat" onClick={startChat}><Icon name="spark" size={14} />{t("聊聊")}</button>
    </footer>
  </>;
}

function StageSheet({ stage, overview, displayStage, displayItem, kindLabel, onOpen }: {
  stage: OverviewStage; overview: KnowledgeOverviewView; displayStage: (stage: OverviewStage) => StageDisplay;
  displayItem: (item: OverviewItem) => ItemDisplay; kindLabel: (kind: OverviewItem["kind"]) => string; onOpen: (entry: SheetEntry) => void;
}) {
  const { t } = useI18n();
  const shown = displayStage(stage);
  const items = useMemo(() => overview.items.filter((item) => item.kind !== "ask" && item.stageId === stage.id).sort((a, b) => b.weight - a.weight), [overview.items, stage.id]);
  return <div className="overview-sheet-scroll" key={stage.id}>
    <div className="overview-sheet-grid">
      <div>
        <div className="overview-sheet-meta"><span className="overview-kind-tag is-kind-line">{t("人生阶段")}</span>{shown.range ? <time>{shown.range}</time> : null}</div>
        <h2 className="overview-sheet-title" tabIndex={-1}>{shown.title}</h2>
        {shown.summary ? <div className="overview-sheet-mine"><b>{t("这一段")}</b><p>{shown.summary}</p></div> : null}
        <section className="overview-sheet-block" aria-label={t("这一段的全部理解")}>
          <h3>{t("这一段的全部理解")} <em>{items.length}</em></h3>
          <div className="overview-stage-list">
            {items.length ? items.map((item) => {
              const itemShown = displayItem(item);
              return <button key={item.id} type="button" className={`overview-stage-row is-kind-${item.kind}`} onClick={() => onOpen({ kind: "item", itemId: item.id })}>
                <span className={`overview-kind-dot is-kind-${item.kind}`} aria-hidden="true" />
                <span className="overview-stage-row-body"><b>{itemShown.title}</b><small>{kindLabel(item.kind)} · {t("分量 ${weight}", { weight: item.weight })}</small><p>{itemShown.summary}</p></span>
              </button>;
            }) : <p className="overview-sheet-note">{t("这一段还没有放到路上的理解。")}</p>}
          </div>
        </section>
        {stage.pageId ? <section className="overview-sheet-block">
          <button type="button" className="overview-pill" onClick={() => onOpen({ kind: "page", pageId: stage.pageId!, title: shown.title })}>{t("打开阶段页")} <Icon name="arrow" size={14} /></button>
        </section> : null}
      </div>
      <aside className="overview-sheet-aside" />
    </div>
  </div>;
}

function PageSheet({ entry, revision, onOpen }: { entry: { kind: "page"; pageId: string; title: string }; revision: number; onOpen: (entry: SheetEntry) => void }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const shownTitle = demo.title(entry.title);
  return <div className="overview-sheet-scroll" key={entry.pageId}>
    <div className="overview-sheet-grid">
      <div>
        <div className="overview-sheet-meta"><span className="overview-kind-tag">{t("知识库页面")}</span><span className="overview-sheet-weight">{demo.path(entry.pageId.split("/").at(-1) || "")}</span></div>
        <h2 className="overview-sheet-title" tabIndex={-1}>{shownTitle}</h2>
        <div className="overview-sheet-divider"><span>{t("原文")}</span></div>
        <SheetPageContent pageId={entry.pageId} revision={revision} onPageLink={(pageId) => onOpen({ kind: "page", pageId, title: pageId.split("/").at(-1) || pageId })} />
      </div>
      <aside className="overview-sheet-aside" />
    </div>
  </div>;
}

function MapSheet({ groups, onClose }: { groups: MapGroup[]; onClose: () => void }) {
  const { t } = useI18n();
  const shown = groups.filter((group) => group.entries.some((entry) => entry.count > 0));
  return <div className="overview-sheet-scroll" key="map">
    <div className="overview-sheet-grid">
      <div>
        <div className="overview-sheet-meta"><span className="overview-kind-tag is-kind-line">{t("知识库")}</span><time>wiki/ · sources/</time></div>
        <h2 className="overview-sheet-title" tabIndex={-1}>{t("整个知识库的结构")}</h2>
        <div className="overview-sheet-mine"><b>{t("怎么读这张图")}</b><p>{t("从上往下是结论，从下往上是证据。每个文件夹，都是我回答你的一类问题。")}</p></div>
        {shown.length ? shown.map((group, index) => <section className="overview-map-layer" key={group.label}>
          <h4>{t("第 ${index} 层 · ${label}", { index: index + 1, label: group.label })} <small>{group.description}</small></h4>
          {group.entries.filter((entry) => entry.count > 0).map((entry) => <Link key={entry.label} to={entry.to} className="overview-map-row" onClick={onClose}>
            <span><b>{entry.label}</b><small>{t("${count} 条", { count: entry.count })}</small></span>
            <Icon name="arrow" size={14} />
          </Link>)}
        </section>) : <p className="overview-sheet-note">{t("知识库里还没有整理出的理解。")}</p>}
      </div>
      <aside className="overview-sheet-aside" />
    </div>
  </div>;
}

export function OverviewSheet(props: SheetProps) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const { overview, stack, wide, visited, feedback, mapGroups, displayItem, displayStage, kindLabel, onFeedback, onBack, onClose, onToggleWide, onOpen } = props;
  const sheetRef = useRef<HTMLElement>(null);
  const top = stack.at(-1);
  useEffect(() => {
    if (!top) return;
    const timer = window.setTimeout(() => {
      const heading = sheetRef.current?.querySelector<HTMLElement>(".overview-sheet-title");
      heading?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [top]);
  if (!top) return null;
  const item = top.kind === "item" ? overview.items.find((candidate) => candidate.id === top.itemId) : undefined;
  const stage = top.kind === "stage" ? overview.stages.find((candidate) => candidate.id === top.stageId) : undefined;
  const stageForItem = item ? overview.stages.find((candidate) => candidate.id === item.stageId) : undefined;
  const crumbTitle = top.kind === "item" ? (item ? displayItem(item).short : "") : top.kind === "stage" ? (stage ? displayStage(stage).short : "") : top.kind === "page" ? demo.title(top.title) : t("知识库结构");
  const stageCrumb = stageForItem ? displayStage(stageForItem) : undefined;
  return <aside ref={sheetRef} className={`overview-sheet${wide ? " is-wide" : ""}`} aria-label={t("阅读侧页")} role="dialog">
    <div className="overview-sheet-head">
      <button type="button" className="overview-sheet-icon" onClick={onBack} disabled={stack.length <= 1} aria-label={t("返回上一页")} title={t("返回上一页")}><Icon name="back" size={16} /></button>
      <nav className="overview-sheet-crumbs" aria-label={t("当前位置")}>
        <button type="button" onClick={onClose}>{t("总览")}</button>
        {stageCrumb && top.kind === "item" ? <><span aria-hidden="true">›</span><button type="button" onClick={() => stageForItem && onOpen({ kind: "stage", stageId: stageForItem.id })}>{stageCrumb.short}</button></> : null}
        <span aria-hidden="true">›</span><span className="overview-sheet-current" title={crumbTitle}>{crumbTitle}</span>
      </nav>
      <button type="button" className="overview-sheet-icon" onClick={onToggleWide} aria-label={wide ? t("收起为侧页") : t("展开为整页")} title={wide ? t("收起为侧页") : t("展开为整页")}><ExpandIcon shrink={wide} /></button>
      <button type="button" className="overview-sheet-icon" onClick={onClose} aria-label={t("关闭，回到总览")} title={t("关闭，回到总览")}><Icon name="close" size={16} /></button>
    </div>
    {top.kind === "item" && item ? <ItemSheet item={item} overview={overview} revision={props.revision} feedback={feedback[item.id]} visited={visited} displayItem={displayItem} displayStage={displayStage} kindLabel={kindLabel} onFeedback={onFeedback} onOpen={onOpen} onClose={onClose} />
      : top.kind === "stage" && stage ? <StageSheet stage={stage} overview={overview} displayStage={displayStage} displayItem={displayItem} kindLabel={kindLabel} onOpen={onOpen} />
      : top.kind === "page" ? <PageSheet entry={top} revision={props.revision} onOpen={onOpen} />
      : top.kind === "map" ? <MapSheet groups={mapGroups} onClose={onClose} />
      : <div className="overview-sheet-scroll"><p className="overview-sheet-note">{t("这一条已经不在当前的知识库里了。")}</p></div>}
  </aside>;
}
