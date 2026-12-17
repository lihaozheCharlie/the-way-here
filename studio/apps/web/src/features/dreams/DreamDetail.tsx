import { useEffect, useRef, useState } from "react";
import type { DreamCitation, DreamCollection, DreamFinding, DreamRun } from "@the-way-here/shared";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { BookPage, PagerMore } from "../../shared/book/BookPage";
import { useColumnPager } from "../../shared/book/paging";
import { useBookTurn } from "../../shared/book/turn";
import { openContextAgent } from "../collaboration/model";
import { tr, useI18n } from "../../shared/i18n";
import { PagePeek } from "./PagePeek";
import { dreamDay, dreamLanes, dreamParagraphs, dreamTitle, pointKey, spaceDreamNodes, type PathNode } from "./dream-model";

const verdicts: Record<DreamFinding["verdict"], string> = { supported: "已印证", partial: "部分印证", unknown: "无法验证", contradicted: "被现实纠正" };
// 设计稿里的路径颜色：现实与三条梦各占一色，取自页签色与印色。
const colors = ["var(--book-tab-know)", "var(--stamp)", "var(--book-tab-logs)", "var(--book-tab-talks)"];
const evidenceKey = (cite: DreamCitation) => JSON.stringify([cite.pageId, cite.line, cite.quote]);

export function DreamFork({ count = 3, animate = false }: { count?: number; animate?: boolean }) {
  const paths = Math.max(1, Math.min(count, 4));
  return <svg className={`dfork${animate ? " live" : ""}`} viewBox="0 0 700 150" aria-hidden="true">
    <path d="M35 75H230" stroke={colors[0]} />
    {Array.from({ length: paths }, (_, i) => {
      const y = paths === 1 ? 75 : 28 + (94 / (paths - 1)) * i;
      return <path key={i} d={`M230 75C293 75 295 ${y} 360 ${y}H665`} stroke={colors[i]} strokeDasharray={i ? "6 7" : undefined} />;
    })}
    <circle cx="230" cy="75" r="7" fill={colors[1]} />
  </svg>;
}

function FindingBadge({ verdict }: { verdict: DreamFinding["verdict"] }) {
  return <span className={`vd ${verdict}`}>{tr(verdicts[verdict])}</span>;
}

function Evidence({ items, onPeek }: { items: DreamCitation[]; onPeek: (pageId: string) => void }) {
  const { t } = useI18n();
  if (!items.length) return null;
  const unique = [...new Map(items.map(item => [evidenceKey(item), item])).values()];
  return <ul className="evd">{unique.map((cite, i) => <li key={cite.pageId + cite.line + i}>
    {cite.pageId.startsWith("dream-") ? <b>{t("你的自述")}</b> :
      <button type="button" className="lk sm" onClick={() => onPeek(cite.pageId)}
        aria-label={t("读「${title}」的原文", { title: cite.pageId.split("/").at(-1) })}>
        {cite.pageId.split("/").at(-1)} · {t("第 ${line} 行", { line: cite.line })}
      </button>}
    {cite.date && <time dateTime={cite.date}>{cite.date}</time>}<p>{t("「${quote}」", { quote: cite.quote })}</p>
  </li>)}</ul>;
}

function PathExplorer({ run, fork, correct, onPeek }: { run: DreamRun; fork: (node: PathNode) => void; correct: (node: PathNode) => void; onPeek: (pageId: string) => void }) {
  const { t } = useI18n();
  const report = run.report!;
  const lanes = dreamLanes(run, report);
  const start = run.point.decisionAt.earliest;
  const end = run.until ?? run.finishedAt?.slice(0, 10) ?? run.createdAt.slice(0, 10);
  const startYear = Number(start.slice(0, 4));
  const years = [...new Set([startYear, Math.max(startYear, Number(end.slice(0, 4))),
    ...lanes.flatMap(lane => lane.nodes.flatMap(node => node.year ? [node.year] : []))])].sort((a, b) => a - b);
  const [hidden, setHidden] = useState<string[]>([]);
  const [query, setQuery] = useSearchParams();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const triggerRef = useRef<HTMLElement | SVGElement | null>(null);
  const active = lanes.filter(lane => !hidden.includes(lane.id));
  const hasUndated = active.some(lane => lane.nodes.some(node => node.year === undefined));
  const selected = active.flatMap(lane => lane.nodes).find(node => node.id === query.get("node"));
  const selectedId = selected?.id;
  const yearParam = query.get("year");
  const displayedYear = yearParam === "undated" && hasUndated ? undefined :
    years.find(value => String(value) === yearParam) ?? years[0];
  function setSelection(year?: number, node?: PathNode) {
    setQuery(current => {
      const next = new URLSearchParams(current);
      next.set("year", String(year ?? "undated"));
      if (node) next.set("node", node.id); else next.delete("node");
      return next;
    }, { replace: true, preventScrollReset: true });
  }
  function revealInspector() {
    headingRef.current?.focus({ preventScroll: true });
    headingRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function openNode(node: PathNode, trigger: HTMLElement | SVGElement) {
    triggerRef.current = trigger;
    if (selectedId === node.id) revealInspector();
    else setSelection(node.year, node);
  }
  useEffect(() => {
    if (!selectedId) return;
    const frame = requestAnimationFrame(revealInspector);
    return () => cancelAnimationFrame(frame);
  }, [selectedId]);
  const baseline = 64 + Math.ceil((lanes.length - 1) / 2) * 60;
  const chartHeight = baseline + Math.floor((lanes.length - 1) / 2) * 60 + 46;
  const firstDay = Date.parse(start);
  const duration = Math.max(86400000, Date.parse(end) - firstDay);
  const left = 200, right = 748;
  const datedX = (date: string) => left + (right - left) * Math.max(0, Math.min(1, (Date.parse(date) - firstDay) / duration));
  const reviewEvidence = selected?.entry?.review.evidence ?? [];
  const basis = selected?.entry?.basis.filter(item => !reviewEvidence.some(cite => evidenceKey(cite) === evidenceKey(item))) ?? [];
  return <div className="path">
    <div className="map">
      <div className="lanes">{lanes.map((lane, index) =>
        <button type="button" style={{ "--c": colors[index] } as React.CSSProperties} key={lane.id}
          className={`lane${hidden.includes(lane.id) ? "" : " on"}`} aria-pressed={!hidden.includes(lane.id)} onClick={() => {
            const visible = !hidden.includes(lane.id);
            if (visible && active.length <= 1) return;
            setHidden(current => visible ? [...current, lane.id] : current.filter(id => id !== lane.id));
            if (visible && lane.nodes.some(node => node.id === selectedId)) setSelection(displayedYear);
          }} aria-label={index ? t("梦 ${letter} · ${title}", { letter: String.fromCharCode(64 + index), title: lane.title }) : lane.title}>
          {index ? t("梦 ${letter} · ", { letter: String.fromCharCode(64 + index) }) : ""}{lane.title}
        </button>)}</div>
      {run.point.actualChoice && <p className="rc"><b>{t("现实选择")}</b>{tr("　")}{run.point.actualChoice}</p>}
      <svg className="dchart" viewBox={`0 0 810 ${chartHeight}`} role="img" aria-label={t("人生路径图")}>
        <path d={`M25 ${baseline}H106`} stroke={colors[0]} strokeWidth="3" />
        {years.map(tick => <line key={tick} x1={datedX(`${tick}-01-01`)} x2={datedX(`${tick}-01-01`)} y1="26" y2={chartHeight - 25}
          stroke={tick === displayedYear ? "var(--stamp)" : "var(--rule)"} strokeDasharray="4 6" />)}
        {lanes.map((lane, i) => {
          const y = baseline + 60 * Math.ceil(i / 2) * (i % 2 ? -1 : 1);
          const dim = hidden.includes(lane.id);
          const positions = spaceDreamNodes(lane.nodes.map(node => node.year ? datedX(node.date ?? `${node.year}-07-01`) : undefined), left, right, 57);
          return <g key={lane.id} opacity={dim ? .19 : 1}>
            <path d={`M106 ${baseline}C145 ${baseline} 148 ${y} 180 ${y}H772`} fill="none" stroke={colors[i]} strokeWidth="2.8" strokeDasharray={i ? "5 6" : undefined} />
            {lane.nodes.map((node, n) => {
              const verdict = node.entry?.review.verdict;
              const r = selected?.id === node.id ? 10 : 8;
              const fill = verdict === "unknown" || verdict === "partial" ? "var(--paper)" : colors[i];
              const x = positions[n]!;
              const spaced = positions.every((other, idx) => idx === n || Math.abs(other - x) >= 92);
              return <g key={node.id} className="gn" transform={`translate(${x} ${y})`} role={dim ? undefined : "button"}
                aria-label={dim ? undefined : lane.title + " · " + node.label} tabIndex={dim ? undefined : 0}
                aria-description={verdict ? tr(verdicts[verdict]) : tr("真实记录")}
                aria-pressed={dim ? undefined : selectedId === node.id} onClick={dim ? undefined : event => openNode(node, event.currentTarget)}
                onKeyDown={event => { if (!dim && ["Enter", " "].includes(event.key)) { event.preventDefault(); openNode(node, event.currentTarget); } }}>
                <title>{node.label}</title><circle r="24" fill="transparent" />
                {verdict === "contradicted" ? <rect x="-6" y="-6" width="12" height="12" rx="2" fill="var(--paper)" stroke={colors[i]} strokeWidth="2.5" transform="rotate(45)" /> :
                  <circle r={r} fill={fill} stroke={colors[i]} strokeWidth="2.5" />}
                {verdict === "partial" && <path d={`M0 -${r} A${r} ${r} 0 0 1 0 ${r} Z`} fill={colors[i]} />}
                {verdict === "supported" && <path d="M-3 0L-1 2L3 -2" stroke="var(--paper)" strokeWidth="1.5" fill="none" />}
                {!dim && spaced && <text y="-15" textAnchor="middle" className="cap" aria-hidden="true">{node.label.length > 10 ? node.label.slice(0, 10) + "…" : node.label}</text>}
              </g>;
            })}
          </g>;
        })}
        <circle cx="106" cy={baseline} r="8" fill={colors[1]} /><text x="88" y={baseline - 21} className="cap">{t("入梦点")}</text>
      </svg>
      <div className="yrs" role="group" aria-label={t("年份")}>{[...years, ...(hasUndated ? [undefined] : [])].map(tick =>
        <button type="button" key={tick ?? "undated"} className={`chip${displayedYear === tick ? " on" : ""}`} aria-pressed={displayedYear === tick}
          onClick={() => setSelection(tick)}>{tick ?? t("时间未标注")}</button>)}</div>
      <div className="slices"><b>{displayedYear ?? t("时间未标注")}</b>{active.map(lane => {
        const nodes = lane.nodes.filter(node => node.year === displayedYear);
        return <div className="sl" key={lane.id}><strong>{lane.title}</strong>
          {nodes.length ? nodes.map(node => <button type="button" key={node.id} className={`slb${selectedId === node.id ? " on" : ""}`}
            aria-pressed={selectedId === node.id} onClick={event => openNode(node, event.currentTarget)}>
            <b>{node.label}</b><span>{node.text}</span>
          </button>) : <small>{lane.nodes.length ? t("这一年没有单独的节点") : t("这条路暂缺可展示的节点")}</small>}</div>;
      })}</div>
    </div>
    <div className="insp">
      {selected ? <>
        <h4 ref={headingRef} tabIndex={-1}>{selected.label}</h4>
        {selected.date && <time dateTime={selected.date}>{selected.date}</time>}
        {dreamParagraphs(selected.text).map((paragraph, index) => <p key={index}>{paragraph}</p>)}
        {selected.entry?.condition && <p className="dmu">{selected.entry.condition}</p>}
        {(selected.entry || selected.evidence?.length) && <details className="dtd">
          <summary className="lk sm">{t("查看依据与核对")}</summary>
          <div className="dtb">
            {selected.entry && <><FindingBadge verdict={selected.entry.review.verdict} /><p>{selected.entry.review.text}</p></>}
            <Evidence items={selected.evidence ?? reviewEvidence} onPeek={onPeek} />
            {!!basis.length && <><h5>{t("推演时的依据")}</h5><Evidence items={basis} onPeek={onPeek} /></>}
          </div>
        </details>}
        <div className="dact">
          {selected.entry && <button type="button" className="btn" onClick={() => fork(selected)}>{t("以这个节点再梦一次")}</button>}
          <button type="button" className="btn" onClick={() => correct(selected)}>{t("我觉得不对，补充一下")}</button>
        </div>
      </> : <p className="dmu">{t("点一个节点，看看那时你会怎么做。实线是现实，虚线是梦里的路。")}</p>}
    </div>
  </div>;
}

function Toggle({ label, children }: { label: string; children: React.ReactNode }) {
  return <details className="dtd"><summary className="lk sm">{label}</summary><div className="dtb">{children}</div></details>;
}

export function DreamDetail({ run, previous, previousMissing, collection, busy, favorite, rerun, save, fork, correct, alert, remove, sheet }: {
  run: DreamRun; previous?: DreamRun; previousMissing: boolean; collection: DreamCollection; busy: boolean; favorite: () => void; rerun: () => void;
  save: (key: number) => void; fork: (node: PathNode) => void; correct: (node?: PathNode) => void; alert?: React.ReactNode;
  remove?: () => void; sheet?: React.ReactNode;
}) {
  const { t } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const turn = useBookTurn();
  const report = run.report!;
  const title = dreamTitle(run);
  const [confirm, setConfirm] = useState<number>();
  const [peek, setPeek] = useState<string>();
  const [listRoot, listCols, pager] = useColumnPager(run.id);
  const nodes = report.branches.flatMap(branch => branch.timeline);
  const corrected = nodes.filter(node => node.review.verdict === "contradicted");
  const saved = collection.favorites.includes(run.id);
  const reviewedCount = nodes.filter(node => node.review.verdict !== "unknown" && node.review.evidence.length).length;
  const validated = report.verification !== "unreviewed" && reviewedCount > 0;
  const hits = report.backtest?.filter(item => item.review.verdict === "supported").length ?? 0;
  const confidence = !validated ? "未核对" : reviewedCount < nodes.length / 2 ? "中低"
    : reviewedCount >= 3 && report.backtest?.length && hits >= 2 && hits > report.backtest.length / 2 ? "较高" : "中";
  const takeaways = validated ? report.takeaways ?? [] : [];
  const isFork = previous && pointKey(previous.point.source) !== pointKey(run.point.source);
  const prior = !isFork ? previous?.report : undefined;
  const branchNames = new Set(report.branches.map(branch => branch.title));
  const priorNames = new Set(prior?.branches.map(branch => branch.title) ?? []);
  const added = [...branchNames].filter(branchTitle => !priorNames.has(branchTitle));
  const removed = [...priorNames].filter(branchTitle => !branchNames.has(branchTitle));
  const updated = prior ? report.branches.flatMap(branch => {
    const old = prior.branches.find(item => item.title === branch.title);
    if (!old) return [];
    return branch.timeline.flatMap(entry => {
      const before = old.timeline.find(item => item.horizon === entry.horizon);
      if (!before) return [{ branch: branch.title, node: entry.horizon, detail: tr("本版新增节点") }];
      if (before.review.verdict !== entry.review.verdict) return [{ branch: branch.title, node: entry.horizon, detail: `${tr(verdicts[before.review.verdict])} → ${tr(verdicts[entry.review.verdict])}` }];
      return before.possibility !== entry.possibility || before.review.revision !== entry.review.revision || before.review.text !== entry.review.text
        ? [{ branch: branch.title, node: entry.horizon, detail: tr("推演或核对说明有更新") }] : [];
    });
  }) : [];
  const forkChoices = dreamLanes(run, report).slice(1).flatMap(lane => lane.nodes.at(-1) ?? []);
  const talk = (text: string) => openContextAgent({ mode: "read", attachedContext: { topicId: `dream-${run.id}`, title,
    currentUnderstanding: text, reason: "这是从梦境带回来的推演，想结合我的实际情况继续聊。" } });
  const returnContext = { returnTo: `/dreams/${run.id}${location.search}`, returnLabel: t("返回梦境") };
  return <>
    <BookPage page="ddetail" pager={pager} overlay={peek ? <PagePeek pageId={peek} returnTo={returnContext} onClose={() => setPeek(undefined)} /> : sheet}
      tools={<>
        <button type="button" disabled={busy} aria-pressed={saved} onClick={favorite}>{saved ? t("已收藏") : t("收藏")}</button>
        <button type="button" onClick={rerun}>{t("再梦一次")}</button>
        {run.resumable && <button type="button" onClick={() => (turn ? turn("forward", () => navigate(`/dreams/${run.id}/progress`)) : navigate(`/dreams/${run.id}/progress`))}>{t("继续核对")}</button>}
        {remove && <button type="button" onClick={remove}>{t("删除梦境")}</button>}
      </>}>
      <div className="wr">
        {alert}
        <div className="pgs ddtl" ref={listRoot} aria-label={title}><div className="cols dd" ref={listCols}>
          <h2 className="dh">{title}</h2>
          <div className="dm">
            <span className="dst">{t("入梦点 ${date}", { date: run.point.decisionAt.earliest })}{run.point.decisionAt.latest !== run.point.decisionAt.earliest && " " + t("至 ${date}", { date: run.point.decisionAt.latest })}</span>
            {run.until && <span className="dst">{t("梦到 ${date}", { date: run.until })}</span>}
            {nodes.length > 0 && <span className="dst">{t("现实与 ${count} 条假如", { count: report.branches.filter(branch => branch.timeline.length > 0).length })}</span>}
            {!validated && nodes.length > 0 && <span className="dst">{t("未核对的梦")}</span>}
            {run.finishedAt && <time dateTime={run.finishedAt}>{t("${time} 醒来", { time: dreamDay(run.finishedAt) })}</time>}
            {run.previousRunId && (previousMissing ? <small>{t("关联梦境已删除")}</small> :
              <Link className="lk sm" to={`/dreams/${run.previousRunId}`}>{isFork ? t("查看来源梦境") : t("查看上一版")}</Link>)}
          </div>
          {(report.summary?.trim() || nodes.length === 0) && <section className="ds">
            <h3>{t("梦境总结")}</h3>
            {report.summary?.trim() ? dreamParagraphs(report.summary).map((paragraph, index) => <p key={index}>{paragraph}</p>)
              : <p>{t("这次梦没有展开到后来的生活。")}</p>}
          </section>}
          {nodes.length > 0 && <section className="ds"><h3>{t("人生路径")}</h3>
            <PathExplorer run={run} fork={fork} correct={correct} onPeek={setPeek} /></section>}
          {validated && report.branches.length > 0 && <section className="ds"><h3>{t("路径对比")}</h3>
            <table className="dtab"><thead><tr><th scope="col">{t("对比")}</th><th scope="col">{t("现实")}</th>
              {report.branches.map(branch => <th scope="col" key={branch.id}>{branch.title}</th>)}</tr></thead><tbody>
              {report.comparison?.length ? report.comparison.map((row, i) => <tr key={i}><th scope="row">{row.dimension}</th><td>{row.actual}</td>
                {report.branches.map(branch => {
                  const cell = row.branches.find(item => item.id === branch.id);
                  return <td key={branch.id}><p>{cell?.text ?? t("暂无对比")}</p></td>;
                })}</tr>) : <tr><th scope="row">{t("路径落点")}</th><td>{report.actualPath.text}</td>
                {report.branches.map(branch => {
                  const last = branch.timeline.at(-1);
                  return <td key={branch.id}><p>{last?.review.revision ?? last?.possibility ?? t("暂无推演")}</p></td>;
                })}</tr>}
            </tbody></table>
          </section>}
          {report.decision?.trim() && report.decision.trim() !== title && <Toggle label={t("查看原始推演设定")}>
            {dreamParagraphs(report.decision).map((paragraph, index) => <p key={index}>{paragraph}</p>)}
          </Toggle>}
          {prior && <Toggle label={t("与上一版的差别")}>
            {added.length > 0 && <p>{t("本版新增")}{tr("　")}{added.join(tr("、"))}</p>}
            {removed.length > 0 && <p>{t("仅在上一版")}{tr("　")}{removed.join(tr("、"))}</p>}
            {updated.length > 0 && <ul>{updated.map(item => <li key={item.branch + item.node}>{item.branch} · {item.node} · {item.detail}</li>)}</ul>}
            {prior.summary && prior.summary !== report.summary && <h5>{t("上一版摘要")}</h5>}
            {prior.summary && prior.summary !== report.summary && <p>{prior.summary}</p>}
            {!added.length && !removed.length && !updated.length && prior.summary === report.summary && <p>{t("两版的路径和摘要相同。")}</p>}
          </Toggle>}
          {validated && <Toggle label={t("查看整份梦境的核对")}>
            <p className="dmu">{t("可信度")} {tr(confidence)}</p>
            {report.unchanged && <p>{report.unchanged}</p>}
            {report.changed && <p>{report.changed}</p>}
            <div className="dm">{Object.entries(verdicts).map(([key, label]) => <span key={key} className={`vd ${key}`}>{nodes.filter(node => node.review.verdict === key).length} {t(label)}</span>)}
              {!!report.backtest?.length && <span className="vd">{t("回测命中")} {hits}/{report.backtest.length}</span>}</div>
            {!!report.backtest?.length && <Toggle label={t("查看回测依据")}>{report.backtest.map(({ claim, review }, i) =>
              <div key={i}><p>{claim}</p><p><FindingBadge verdict={review.verdict} /> {review.text}</p><Evidence items={review.evidence} onPeek={setPeek} /></div>)}</Toggle>}
          </Toggle>}
          {(report.branchLimitReason || report.branches.some(branch => branch.gaps.length > 0)) && <Toggle label={t("查看推演里的资料缺口")}>
            {report.branchLimitReason && <p>{report.branchLimitReason}</p>}
            {report.branches.filter(branch => branch.gaps.length > 0).map(branch => <div key={branch.id}><h5>{branch.title}</h5>
              <ul>{branch.gaps.map((gap, i) => <li key={i}>{gap}</li>)}</ul></div>)}
          </Toggle>}
          {validated && corrected.length > 0 && <Toggle label={t("查看修正过的节点")}>
            {corrected.map((entry, i) => <div key={i}><h5>{entry.horizon}</h5>
              {entry.review.revision && <p>{entry.review.revision}</p>}
              <p>{t("原推演")}{tr("　")}{entry.possibility}</p>
              <p>{entry.review.text}</p><Evidence items={entry.review.evidence} onPeek={setPeek} />
            </div>)}
          </Toggle>}
          <section className="ds">
            {takeaways.length > 0 && <h3>{t("带回现实")}</h3>}
            {takeaways.map((text, key) => {
              const isSaved = collection.insights.some(item => item.runId === run.id && item.key === key && item.text === text);
              return <div className="tk" key={key}><p>{text}</p>
                <div className="dact"><button type="button" className="lk sm" disabled={isSaved || busy} onClick={() => setConfirm(key)}>{isSaved ? t("已收藏洞察") : t("收藏这条洞察")}</button>
                  <button type="button" className="lk sm" onClick={() => talk(text)}>{t("聊聊这个")}</button></div>
                {confirm === key && !isSaved && <div className="note" role="group" aria-label={t("确认收藏洞察")}>{t("以梦境启示的身份保存到「已有理解」。")}
                  <div className="dact"><button type="button" className="btn" disabled={busy} onClick={() => save(key)}>{t("确认收藏")}</button>
                    <button type="button" className="btn" onClick={() => setConfirm(undefined)}>{t("取消")}</button></div></div>}
              </div>;
            })}
            {forkChoices.length > 0 && <h3>{t("从这个梦里再分岔")}</h3>}
            <div className="dact">
              {forkChoices.map(node => <button type="button" className="btn" key={node.id} onClick={() => fork(node)}>{t("在「${label}」再梦一次", { label: node.label })}</button>)}
              <button type="button" className="btn" onClick={() => correct()}>{t("补充你记得的，重新核对")}</button>
            </div>
          </section>
        </div></div>
        <PagerMore pager={pager} className="dtl" />
      </div>
    </BookPage>
  </>;
}
