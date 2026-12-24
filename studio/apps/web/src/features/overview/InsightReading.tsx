import { NavLink } from "react-router-dom";
import React, { memo, useLayoutEffect, useRef, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from "react";
import type { Insight, InsightKind, InsightModel, InsightSection, ReadingPart } from "./insights-model";
import { cycleFlow, evidenceRange, insightAtPage, INSIGHT_KINDS, kindName, pageIdFromHref, readingParts, relationLabel, spanText } from "./insights-model";
import { tr, uiDateLocale } from "../../shared/i18n";
import { MarkdownBody } from "../../shared/markdown";
import { mentalModelHref, pageHref } from "../../shared/routing";
import { openContextAgent } from "../collaboration/model";

export type OpenInsight = (id: string, trigger: HTMLElement) => void;

const icons: Record<InsightKind, ReactNode> = {
  line: <><circle cx="12" cy="12" r="8.5" /><path d="m8.5 12 2.2 2.2 4.8-5" /></>,
  cycle: <><path d="M17 4h4v4" /><path d="M20 8a8 8 0 0 0-14-2M7 20H3v-4" /><path d="M4 16a8 8 0 0 0 14 2" /></>,
  system: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>,
  model: <><path d="M9.5 3a4 4 0 0 0-3.8 5.2A4 4 0 0 0 5 15v1.5A3.5 3.5 0 0 0 8.5 20h1" /><path d="M14.5 3a4 4 0 0 1 3.8 5.2A4 4 0 0 1 19 15v1.5a3.5 3.5 0 0 1-3.5 3.5h-1M9.5 20h5" /></>,
};

export function KindIcon({ kind }: { kind: InsightKind }) {
  return <svg className="insights-kind-icon" viewBox="0 0 24 24" aria-hidden="true">{icons[kind]}</svg>;
}

export function KindTag({ kind }: { kind: InsightKind }) {
  return <span className={`insights-tag insights-kind-${kind}`}><KindIcon kind={kind} />{tr(kindName(kind))}</span>;
}

export function insightCount(value: number): string {
  return value.toLocaleString(uiDateLocale());
}

/** 「N 节 · N 字」。英文里 1 后面要用单数，只有一节时另取一条文案。 */
export function sizeText(sections: number, chars: number, about = false): string {
  const values = { sections, chars: insightCount(chars) };
  if (sections === 1) return tr(about ? "1 节 · 约 ${chars} 字" : "1 节 · ${chars} 字", values);
  return tr(about ? "${sections} 节 · 约 ${chars} 字" : "${sections} 节 · ${chars} 字", values);
}

/** 英文里 1 后面要用单数。 */
function countText(count: number, one: string, many: string): string {
  return tr(count === 1 ? one : many, { count });
}

/** 循环的一行流程，挂在主线下面的循环卡和没被牵到的小卡上用。 */
export function cycleFlowLine(insight: Insight): string {
  const { steps, brk } = cycleFlow(insight);
  return [steps.join(" → "), brk ? tr("中断：${brk}", { brk }) : ""].filter(Boolean).join("\u3000");
}

/** 指向另一条判断的按钮：指上去先看结论，点开就地读。 */
export function ClueButton({ insight, onOpen, more = false, children }: { insight: Insight; onOpen: OpenInsight; more?: boolean; children?: ReactNode }) {
  return <button type="button" className={`insights-chip insights-kind-${insight.kind}${more ? " insights-chip--more" : ""}`} data-insights-clue={insight.id} onClick={(event) => onOpen(insight.id, event.currentTarget)}>
    {more ? children : <><KindIcon kind={insight.kind} /><span>{insight.title}</span></>}
  </button>;
}

/** 悬停预览卡：类别、起止、标题和结论。挂在 body 上，不受长卷容器查询的影响。 */
export function InsightPeek({ insight, anchor }: { insight: Insight; anchor: HTMLElement }) {
  const node = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const card = node.current;
    if (!card) return;
    const around = anchor.getBoundingClientRect();
    // 放在按钮右边，放不下就换到左边；上下都不出视口。
    let left = around.right + 12;
    if (left + card.offsetWidth > window.innerWidth - 12) left = Math.max(12, around.left - card.offsetWidth - 12);
    const top = Math.max(12, Math.min(around.top - 10, window.innerHeight - card.offsetHeight - 12));
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
  }, [anchor]);
  const years = spanText(insight);
  return <div className={`insights-peek insights-kind-${insight.kind}`} role="tooltip" ref={node}>
    <div className="insights-kind-row"><KindTag kind={insight.kind} />{years ? <span className="insights-meta">{years}</span> : null}</div>
    <h4 className="insights-peek-title">{insight.title}</h4>
    <div className="insights-peek-verdict">{insight.verdict}</div>
    <span className="insights-peek-go">{tr("点击就地读")} ›</span>
  </div>;
}

function Prose({ body, className = "" }: { body: string; className?: string }) {
  return <div className={`insights-md ${className}`}><MarkdownBody>{body}</MarkdownBody></div>;
}

function Block({ part }: { part: ReadingPart }) {
  const { section, wide, folded } = part;
  const action = section.role === "action";
  const heading = <h4>
    {action ? <span className="insights-block-label">{tr("可以怎么做")}</span> : null}{section.heading}
    {folded ? <span className="insights-meta">{section.hasTable ? tr("表格 · ${chars} 字", { chars: insightCount(section.chars) }) : tr("${chars} 字", { chars: insightCount(section.chars) })}</span> : null}
  </h4>;
  const className = `insights-block insights-block--${section.role}${wide ? " insights-block--wide" : ""}`;
  // 带表格的、偏长的小节先折成一行标题，免得格子被撑开。
  return folded
    ? <details className={className}><summary>{heading}</summary><Prose body={section.body} /></details>
    : <section className={className}>{heading}<Prose body={section.body} /></section>;
}

function StorySection({ section }: { section: InsightSection }) {
  return <section className="insights-nsec"><h4>{section.heading}</h4><Prose body={section.body} className="insights-md--prose" /></section>;
}

/** 「打开完整原文」去的地址：一页一条判断的去这一页，阅读器带着「返回理解自己」；旧库的模型共用一页总览，去模型页里它那一段。 */
function fullPageHref(insight: Insight): string {
  return insight.pageId === insight.id ? pageHref(insight.pageId) : mentalModelHref(insight.id);
}

/** 读一条判断：结论在最上面，然后是骨架和「怎么做」，叙述与证据默认收起，最后是它牵着的线索。 */
// 指到线索上出预览卡时页面会重画；正文里的 Markdown 只在换了一条判断时才重画。
export const InsightReading = memo(function InsightReading({ insight, model, host, titleRef, onOpen, onClose, onStep, onPreview, onLeave }: {
  insight: Insight; model: InsightModel; host: Insight; titleRef: RefObject<HTMLHeadingElement | null>;
  onOpen: OpenInsight; onClose: () => void; onStep: (delta: number) => void; onPreview: (pageId: string) => void; onLeave: () => void;
}) {
  const article = useRef<HTMLElement>(null);
  const { lead, blocks, story, evidence } = readingParts(insight);
  const flow = insight.kind === "cycle" ? cycleFlow(insight) : undefined;
  const siblings = model.ofKind[insight.kind];
  const at = siblings.findIndex((item) => item.id === insight.id);
  const crumbs = host.id === insight.id ? [] : [host.title, insight.title];
  const range = evidenceRange(insight);
  const evidenceSummary = [
    insight.sources.length ? countText(insight.sources.length, "1 条来源", "${count} 条来源") : "",
    range ? `${range.from.replace(/-/g, ".")} — ${range.to.replace(/-/g, ".")}` : "",
    evidence.length ? countText(evidence.length, "1 段记录", "${count} 段记录") : "",
  ].filter(Boolean).join(" · ");
  // 链出去的按关系分组；只链进来、这一条没链回去的并成一组。
  const groups: Array<{ label: string; ids: string[] }> = INSIGHT_KINDS
    .filter((kind) => insight.links[kind].length)
    .map((kind) => ({ label: tr(relationLabel(insight.kind, kind)), ids: insight.links[kind] }));
  const incoming = INSIGHT_KINDS.flatMap((kind) => model.ofKind[kind])
    .filter((other) => model.linkedTo.get(insight.id)?.has(other.id) && !insight.links[other.kind].includes(other.id))
    .map((other) => other.id);
  if (incoming.length) groups.push({ label: tr("提到它的"), ids: incoming });

  useLayoutEffect(() => {
    // MarkdownBody 把页面链接画成 <a>。哪一个指向判断、是哪一类，只有这里知道：画完补上记号，样式、悬停预览和点击都靠它认。
    for (const anchor of article.current?.querySelectorAll<HTMLAnchorElement>('a[href^="/page/"]') ?? []) {
      const target = insightAtPage(model, pageIdFromHref(anchor.getAttribute("href") ?? ""));
      if (target) {
        anchor.dataset.insightsClue = target.id;
        anchor.classList.add(`insights-kind-${target.kind}`);
      } else anchor.dataset.insightsSource = "";
    }
  });

  const intercept = (event: ReactMouseEvent<HTMLElement>) => {
    const anchor = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>("a[href]");
    // 只管正文里画出来的链接。页脚的「打开完整原文」也是指向这一页的地址，它是要走的，不能截。
    if (!anchor?.closest(".insights-md")) return;
    const url = new URL(anchor.href, window.location.href);
    if (url.origin !== window.location.origin || !url.pathname.startsWith("/page/")) return;
    // 正文里的链接默认跳页面。这里截住：指向判断的就地换着读，指向别的页面的开只读弹窗，都不离开这一页。
    event.preventDefault();
    event.stopPropagation();
    const pageId = pageIdFromHref(`${url.pathname}${url.hash}`);
    const target = insightAtPage(model, pageId);
    if (target) onOpen(target.id, anchor);
    else onPreview(pageId);
  };

  const kind = tr(kindName(insight.kind));
  const years = spanText(insight);
  return <>
    <div className="insights-trail">
      <button type="button" className="insights-btn insights-btn--text" onClick={onClose}>‹ {tr("收起")}</button>
      {crumbs.length ? <span className="insights-crumbs">{crumbs.map((crumb, index) => <React.Fragment key={index}>{index ? <i>›</i> : null}<span className={index === crumbs.length - 1 ? "insights-crumbs-current" : undefined}>{crumb}</span></React.Fragment>)}</span> : null}
    </div>
    <article className={`insights-read insights-kind-${insight.kind}`} ref={article} onClickCapture={intercept}>
      <header>
        <div className="insights-kind-row">
          <KindTag kind={insight.kind} />
          {years ? <span className="insights-meta">{years}</span> : null}
          {insight.updatedAt ? <span className="insights-meta">{tr("${date} 更新", { date: insight.updatedAt.slice(5) })}</span> : null}
          <span className="insights-meta">{sizeText(insight.sections.length, insight.chars)}</span>
        </div>
        <h3 className="insights-read-title" tabIndex={-1} ref={titleRef}>{insight.title}</h3>
        {lead ? <div className="insights-read-verdict"><span className="insights-verdict-label">{lead.heading}</span><Prose body={lead.body} className="insights-verdict-body" /></div>
          : insight.verdict ? <div className="insights-read-verdict"><p className="insights-verdict-plain">{insight.verdict}</p></div> : null}
      </header>
      {flow && (flow.steps.length > 0 || flow.brk) ? <div className="insights-loop">
        <div className="insights-loop-steps">
          {flow.steps.map((step, index) => <React.Fragment key={index}>{index ? <i className="insights-loop-arrow">→</i> : null}<span className="insights-loop-step">{step}</span></React.Fragment>)}
          {flow.steps.length ? <i className="insights-loop-back">↺</i> : null}
        </div>
        {flow.brk ? <div className="insights-loop-break"><b>{tr("在哪里中断")}</b><span>{flow.brk}</span></div> : null}
      </div> : null}
      {blocks.length ? <section className="insights-read-grid">{blocks.map((part, index) => <Block key={`${part.section.heading}-${index}`} part={part} />)}</section> : null}
      {story.length ? <details className="insights-fold">
        <summary><b>{tr("展开叙述")}</b><span>{sizeText(story.length, story.reduce((total, section) => total + section.chars, 0), true)}</span>{story.map((section, index) => <i key={`${section.heading}-${index}`}>{section.heading}</i>)}</summary>
        <div className="insights-fold-body">{story.map((section, index) => <StorySection key={`${section.heading}-${index}`} section={section} />)}</div>
      </details> : null}
      {evidence.length || insight.sources.length ? <details className="insights-fold">
        <summary><b>{tr("证据")}</b>{evidenceSummary ? <span>{evidenceSummary}</span> : null}</summary>
        <div className="insights-fold-body">
          {insight.sources.length ? <div className="insights-sources">{insight.sources.slice(0, 40).map((source) => <button type="button" className="insights-source" key={source.id} onClick={() => onPreview(source.id)}>{source.when ? <b>{source.when}</b> : null}<span>{source.label}</span></button>)}</div> : null}
          {evidence.map((section, index) => <StorySection key={`${section.heading}-${index}`} section={section} />)}
        </div>
      </details> : null}
      <section className="insights-threads">
        <h4>{tr("牵着谁")}</h4>
        {!groups.length ? <p>{tr("这一页还没有连到别的判断。")}</p> : null}
        {groups.map((group) => <div className="insights-thread-group" key={group.label}>
          <span className="insights-thread-label">{group.label}</span>
          <div className="insights-chips">{group.ids.flatMap((id) => { const other = model.byId.get(id); return other ? [<ClueButton key={id} insight={other} onOpen={onOpen} />] : []; })}</div>
        </div>)}
      </section>
      <footer className="insights-read-foot">
        <div className="insights-pager">
          <button type="button" className="insights-btn insights-btn--ghost" disabled={at <= 0} onClick={() => onStep(-1)}>{tr("‹ 上一条${kind}", { kind })}</button>
          <button type="button" className="insights-btn insights-btn--ghost" disabled={at < 0 || at >= siblings.length - 1} onClick={() => onStep(1)}>{tr("下一条${kind} ›", { kind })}</button>
        </div>
        <div className="insights-pager">
          <button type="button" className="insights-btn insights-btn--ghost" onClick={() => openContextAgent({ prompt: tr("我觉得关于“${title}”的理解不完全符合我。请先让我说明哪里不准确，再一起找反例。", { title: insight.title }), mode: "write" })}>{tr("不像我？说出来")}</button>
          <NavLink className="insights-btn insights-btn--primary" to={fullPageHref(insight)} state={{ returnTo: "/insights", returnLabel: tr("返回理解自己") }} onClick={onLeave}>{tr("打开完整原文")} ↗</NavLink>
        </div>
      </footer>
    </article>
  </>;
});
