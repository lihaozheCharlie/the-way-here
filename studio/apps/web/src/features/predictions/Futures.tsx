import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { LifeDimension, LifePredictionReport, LifeScenario, PredictionThoughtKind, PredictionView } from "@the-way-here/shared";
import { predictionPathwayLabels } from "@the-way-here/shared";
import { BookPage, BookPageNotices, PagerMore } from "../../shared/book/BookPage";
import { ChapterCatalog, type CatalogEntry, type CatalogGroup } from "../../shared/book/ChapterCatalog";
import { SheetHead } from "../../shared/book/Sheet";
import { BookOverlay } from "../../shared/book/BookOverlay";
import { pagerFromEnd, useColumnPager } from "../../shared/book/paging";
import { useBookTurn } from "../../shared/book/turn";
import { TextArea } from "../../shared/form-controls";
import { demoJsonText, tr, useI18n } from "../../shared/i18n";
import { scenarioProbability } from "./ScenarioEvidence";
import { ScenarioBasis, ScenarioReason } from "./ScenarioBasis";

const stageLabels = { months0_3: "0–3 个月 · 决定期", months3_12: "3–12 个月 · 扛压期", years1_3: "1–3 年 · 验证期", years3_5: "3–5 年 · 分化期" };
const dimensions: LifeDimension[] = ["health", "work", "play", "love"];
const labels = { health: "健康", love: "爱", play: "娱乐", work: "工作" } as const satisfies Record<LifeDimension, string>;
const maximum = 4000;
const scenarioProbabilityLabel = (scenario: LifeScenario) => tr(scenarioProbability(scenario));

/** 一个维度在一条路上会怎样变：现在、将来、有利和要留神的、前提和要做的事。 */
function DimensionBlock({ report, scenario, id }: { report: LifePredictionReport; scenario: LifeScenario; id: LifeDimension }) {
  const { t } = useI18n();
  const current = report.dimensions.find(dimension => dimension.id === id);
  const future = scenario.dimensions.find(dimension => dimension.id === id);
  const conditions = future?.notes.filter(note => note.kind === "condition") ?? [];
  const risks = future?.notes.filter(note => note.kind === "risk") ?? [];
  const actions = scenario.actions.filter(action => action.dimensions?.includes(id));
  const name = t(labels[id]);
  const line = (tag: string, missing: string, text?: string) => <div className="fut-line"><span className="pencil-note">{tag}</span><p>{text ?? t(missing)}</p></div>;
  // 一个维度的几块各自直接排在分栏里，外面不再套一层盒子，每一块自己不拆开：嵌在已经被跨栏切开的盒子里的 avoid，浏览器不认，
  // 标题就会孤零零留在栏底。整体节奏的四个阶段也是这样，一个阶段一块。
  return <>
    <header className="fut-head" role="group" aria-label={name}>
      <h4>{name}{future?.verdict ? <span className="fut-verdict">{tr(future.verdict.label)}</span> : null}</h4>
      {line(t("现在"), "尚待了解", current?.current)}
    </header>
    {line(t("未来"), "尚待补充独立分析", future?.future)}
    <div className="fut-part">
      <div className="pencil-note">{t("有利因素")}</div>
      {future?.gains.length ? <ul className="fut-list">{future.gains.map((text, index) => <li key={index}>{text}</li>)}</ul> : <p className="fut-plain">{t("暂未给出有利因素。")}</p>}
    </div>
    <div className="fut-part">
      <div className="pencil-note">{t("需要关注")}</div>
      {future?.costs.length || risks.length ? <ul className="fut-list">
        {future?.costs.map((text, index) => <li key={`cost-${index}`}>{text}</li>)}
        {risks.map((note, index) => <li key={`risk-${index}`}><b>{note.title}</b>{note.detail}</li>)}
      </ul> : <p className="fut-plain">{t("暂未给出需要关注的因素。")}</p>}
    </div>
    {conditions.map((note, index) => <p className="fut-plain" key={index}><b>{t("前提：${title}", { title: note.title })}</b>{note.detail}</p>)}
    <div className="fut-part">
      <div className="pencil-note">{t("想走稳这条路，${label}上要注意", { label: name })}{actions.length ? `${tr(" · ")}${t("共 ${count} 条行动", { count: actions.length })}` : ""}</div>
      {actions.length ? <ol className="fut-list fut-actions">{actions.map((action, index) => <li key={`${index}-${action.action}`}>
        {action.action}
        {action.reviewAfter && <small>{t("${when}回看", { when: action.reviewAfter })}</small>}
        {action.observation && <small>{t("观察重点：")}{action.observation}</small>}
      </li>)}</ol> : <p className="fut-plain">{t("这份报告尚未给出此维度的具体行动。")}</p>}
    </div>
    {future?.gainShare != null && <p className="pencil-note fut-gain">{t("收益 ${share}%", { share: future.gainShare })} · {t("代价 ${cost}%", { cost: 100 - future.gainShare })}</p>}
  </>;
}

/** 「现在的四个维度」是一张盘点表：一行一个维度，横着读现在、想去哪、被什么牵住。 */
function PresentTable({ report }: { report: LifePredictionReport }) {
  const { t } = useI18n();
  return <table className="fut-now-table">
    <thead><tr><th>{t("维度")}</th><th>{t("现在")}</th><th>{t("想要")}</th><th>{t("当前的限制与牵挂")}</th></tr></thead>
    <tbody>{dimensions.map(id => {
      const current = report.dimensions.find(dimension => dimension.id === id);
      return <tr key={id}>
        <th scope="row">{t(labels[id])}</th>
        <td>{current?.current ?? t("尚待了解")}</td>
        <td>{current?.desired ?? t("尚待了解")}</td>
        <td>{current?.constraints.length ? <ul>{current.constraints.map((text, index) => <li key={index}>{text}</li>)}</ul> : t("尚待了解。")}</td>
      </tr>;
    })}</tbody>
  </table>;
}

/**
 * 看见未来有三页。/predict-self 是「现在的我」和几条可能的路的目录；/predict-self?future=now 是四个维度的现状，一张表；
 * ?future=<编号> 是其中一条路，一整页纸：五年生活、为什么、整体节奏、四个维度顺着排下去，分栏翻页，估计的来路写在右边的窄栏里。
 * 页眉只留「重新预测」和「说说你的想法」。
 */
export function FutureBook({ view, report, generating, scanning, canPredict, refresh, alert }: {
  view: PredictionView; report: LifePredictionReport; generating: boolean; scanning: boolean; canPredict: boolean;
  refresh: (thoughts: string, kind: PredictionThoughtKind) => void; alert?: React.ReactNode;
}) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const turn = useBookTurn();
  const [params] = useSearchParams();
  const [thoughtsOpen, setThoughtsOpen] = useState(false);
  const [dismissed, setDismissed] = useState<string>();
  const [focused, setFocused] = useState(false);
  const stored = view.thoughts || "";
  const [thoughts, setThoughts] = useState(stored);
  const [kind, setKind] = useState<PredictionThoughtKind>(view.thoughtKind || "update");
  const english = demoJsonText(view.knowledgeBaseId, locale, "predictions/state.json", "$.thoughts", stored);
  const shown = !focused && thoughts === stored ? english : thoughts;
  // 目录上点了哪一条，记在地址里，那是另一页（纸页）。now 是「现在的我」的四个维度。
  const picked = params.get("future");
  const scenario = picked && picked !== "now" ? report.scenarios.find(item => item.id === picked) : undefined;
  const onSheet = Boolean(scenario) || picked === "now";
  const order = ["now", ...report.scenarios.map(item => item.id)];
  const position = picked ? order.indexOf(picked) : -1;
  const [root, cols, pager] = useColumnPager(picked ?? "catalog");

  const pathOf = (id: string) => `/predict-self?${new URLSearchParams({ future: id })}`;
  // 往回翻到上一条时落在它的最后一栏，接着往回翻。
  function open(id: string, direction: "forward" | "backward" = "forward", state?: { pager: "end" }) {
    const go = () => navigate(pathOf(id), state ? { state } : undefined);
    if (turn) turn(direction, go); else go();
  }
  const submit = () => { setThoughtsOpen(false); refresh(thoughts === stored ? stored : thoughts, kind); };
  const running = generating || scanning;
  const tools = <>
    <button type="button" disabled={running || !canPredict} onClick={submit}>{scanning ? t("扫描中…") : generating ? t("正在预测…") : t("重新预测")}</button>
    <button type="button" onClick={() => setThoughtsOpen(true)}>{t("说说你的想法")}</button>
  </>;
  const stale = view.stale && view.status !== "failed" && !view.error && view.status !== "running" && (!dismissed || dismissed !== (view.changeToken || "changed"));
  const notices = <>
    {alert}
    {stale && <p className="book-note fut-stale" role="status">{t(canPredict ? "有更新，可以重新预测了" : "请先扫描了解度，再更新预测")}{t("。")}{t("资料或预测规则已发生变化，可能影响原来的判断。")}
      <button type="button" className="lk" disabled={running} onClick={submit}>{t("重新预测")}</button>
      <button type="button" className="lk" onClick={() => setDismissed(view.changeToken || "changed")}>{t("暂时不用")}</button></p>}
    {view.status === "running" && <p className="book-note" role="status">{view.progress ? t(view.progress) : t("正在结合记录和你的想法梳理可能的路径")}{t("。")}{t("你可以先阅读上一版。")}</p>}
    {view.error && <p className="book-note" role="alert">{t("这次预测没有完成：${error}。", { error: view.error })}{t("当前展示的是上次成功生成的旧版，尚未更新。")}</p>}
  </>;
  const overlay = thoughtsOpen ? <BookOverlay className="fut-thoughts" title={t("说说你喜欢什么，想成为什么样的人")} onClose={() => setThoughtsOpen(false)}
    footer={<>
      <span className="pencil-note">{t("与已有记录一起用于预测，可修改或清空。")}{t(" ")}{t("不会写入原始记录。")} · {shown.length} / {maximum}</span>
      <button type="button" className="btn" disabled={running || !canPredict} onClick={submit}>{t("保存想法，更新预测")}</button>
    </>}>
    <p>{t("不必是完整的想法，一句话也可以。你说得越具体，预测就越能贴近你想要的生活。")}</p>
    <TextArea aria-label={t("说说你喜欢什么，想成为什么样的人")} rows={5} maxLength={maximum} value={shown} disabled={running}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      onChange={event => { setThoughts(event.target.value); setKind("update"); }}
      placeholder={t("比如：我最近做产品原型时特别投入，很喜欢那种感觉；比起稳定，我更想成为一个不后悔自己选择的人……")} />
    {!canPredict && <p className="pencil-note">{t("先扫描 Wiki 了解度，达到 ${threshold} 分后可结合想法预测。", { threshold: view.understanding.threshold })}</p>}
  </BookOverlay> : undefined;

  if (!onSheet) {
    const entries: CatalogEntry[] = [
      { key: "now", to: pathOf("now"), label: t("现在的四个维度"), meta: t("现状与想去的方向"), pick: () => open("now") },
      ...report.scenarios.map((item): CatalogEntry => ({
        key: item.id, to: pathOf(item.id), label: item.title, meta: scenarioProbabilityLabel(item),
        note: `${t(predictionPathwayLabels[item.pathway])} · ${item.overview}`, pick: () => open(item.id),
      })),
    ];
    const groups: CatalogGroup[] = [{ key: "futures", entries }];
    return <BookPageNotices value={notices}>
      <BookPage page="futures" title={t("看见未来")} sub={t("基于过去的选择和习惯，看看未来可能通向的几条路。")} pager={pager} tools={tools} overlay={overlay}>
        <div className="wr fut-catalog">
          <p className="fut-now"><span className="pencil-note">{t("现在的我")}</span>{report.current}</p>
          <ChapterCatalog label={t("未来的几种可能")} pager={[root, cols, pager]} groups={groups}
            empty={<p className="book-note">{t("未来的可能，还需要多了解一些")}{t("。")}{t("补充近期的工作、居住或生活安排后，可以重新预测。")}</p>} />
          {!report.scenarios.length && <p className="book-note fut-none" role="status">{t("未来的可能，还需要多了解一些")}{t("。")}{t("补充近期的工作、居住或生活安排后，可以重新预测。")}</p>}
          {view.generatedAt && <p className="pencil-note fut-date">{t("更新于 ${when} · 根据当时的记录与想法生成", { when: new Date(view.generatedAt).toLocaleString(locale === "en" ? "en" : "zh-CN") })}</p>}
          <p className="pencil-note">{t("这是当前轨迹投出的影子。你的选择变了，它也会跟着变。")}</p>
        </div>
      </BookPage>
    </BookPageNotices>;
  }

  return <BookPageNotices value={notices}>
    <BookPage page="future" pager={pager} tools={tools} overlay={overlay} back={{ label: t("看见未来"), to: "/predict-self" }}
      neighbors={{ previous: position > 0 ? () => open(order[position - 1]!, "backward", pagerFromEnd) : undefined, next: position >= 0 && position < order.length - 1 ? () => open(order[position + 1]!) : undefined }}>
      <div className={`wr sheet fut-sheet${scenario ? "" : " fut-now"}`}>
        <div className="sheet-main">
          {scenario
            ? <SheetHead meta={t(predictionPathwayLabels[scenario.pathway])} title={scenario.title} />
            : <SheetHead meta={t("现在的我")} title={t("现在的四个维度")} />}
          <div className="pgs" ref={root}><div className="cols sh" ref={cols}>
            {scenario ? <>
              {scenario.pathway === "wildcard" && <p className="pencil-note fut-wildcard" role="status">{t("未来偶尔会带来意想不到的转弯。愿你保持清醒，也给变化留一点空间，慢慢找到自己的方向。")}</p>}
              <p className="fut-lead">{scenario.overview}</p>
              <p>{scenario.week}</p>
              <p><b className="fut-label">{t("这条路的取舍")}</b>{scenario.choice}</p>
              <h3>{t("为什么可能这样走")}</h3>
              <ScenarioReason scenario={scenario} />
              <h3>{t("整体节奏")}</h3>
              {scenario.stages.map((stage, index) => <section key={stage.period} className="fut-stage">
                <h4><i>{index + 1}.</i>{t(stageLabels[stage.period])}</h4><p>{stage.change}</p><p className="pencil-note">{t("成立条件：")}{stage.condition}</p>
              </section>)}
              <h3>{t("四个维度")}</h3>
              {dimensions.map(id => <DimensionBlock key={id} id={id} report={report} scenario={scenario} />)}
            </> : <PresentTable report={report} />}
          </div></div>
          <PagerMore pager={pager} />
        </div>
        {scenario ? <aside className="marg">
          <ScenarioBasis report={report} scenario={scenario} />
          <p className="pencil-note">{t("收益与代价为五档主观权衡，不是健康或幸福评分；依据不足时留空。")}</p>
        </aside> : null}
      </div>
    </BookPage>
  </BookPageNotices>;
}
