import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { DreamEnvironment, DreamPointCandidate, DreamPointInput, DreamRunListItem } from "@the-way-here/shared";
import { BookPage } from "../../shared/book/BookPage";
import { useColumnPager } from "../../shared/book/paging";
import { tr, useI18n } from "../../shared/i18n";
import { PagePeek } from "./PagePeek";
import { pointKey } from "./dream-model";

type Tab = "stages" | "mine" | "saved" | "ignored";

/** 入梦点：人生里有分岔的时刻，梦从这里开始。按阶段分组，写不下翻页。 */
export function DreamPoints({ points, described, runs, fresh, discovering, discovery, choose, describe, discover, preferences, busy, loading, prefer, inspect, alert, initialTab }: {
  points: DreamPointCandidate[]; described: DreamPointCandidate[]; runs: DreamRunListItem[]; fresh: string[];
  discovering: boolean; discovery?: number; choose: (point: DreamPointCandidate) => void; describe: () => void; discover: () => void;
  preferences: Record<string, "saved" | "ignored">; busy: boolean; loading?: boolean;
  prefer: (key: string, preference: "saved" | "ignored" | null) => void;
  inspect: (point: DreamPointInput) => Promise<DreamEnvironment>;
  alert?: React.ReactNode; initialTab?: string;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>(initialTab === "mine" ? "mine" : "stages");
  const [open, setOpen] = useState<string>();
  const [coverage, setCoverage] = useState<Record<string, number | null>>({});
  const [peek, setPeek] = useState<string>();
  const inspecting = useRef(new Set<string>());
  const all = [...points, ...described];
  const shown = tab === "stages" ? points.filter(point => preferences[pointKey(point.source)] !== "ignored")
    : tab === "mine" ? described : all.filter(point => preferences[pointKey(point.source)] === tab);
  // 按人生阶段分组：阶段本身也是可入梦的一个点，排在组首行；具体决策跟在它后面。近的阶段在前。
  const groups: Array<{ title?: string; points: DreamPointCandidate[] }> = [];
  if (tab === "stages") {
    const stageRows = new Map<string, DreamPointCandidate[]>();
    const order: Array<{ id: string; end: string }> = [];
    for (const point of points) {
      if (point.source.kind === "life-stage") {
        stageRows.set(point.source.pageId, [point]);
        order.push({ id: point.source.pageId, end: point.stageEnd ?? point.stageStart ?? "" });
      }
    }
    const other: DreamPointCandidate[] = [];
    for (const point of shown) {
      if (point.source.kind === "life-stage") continue;
      const row = point.stageId ? stageRows.get(point.stageId) : undefined;
      (row ?? other).push(point);
    }
    for (const { id } of order.sort((a, b) => b.end.localeCompare(a.end))) groups.push({ points: stageRows.get(id)! });
    if (other.length) groups.push({ title: tr("其他时刻"), points: other });
  } else {
    groups.push({ points: [...shown].sort((a, b) => (a.stageStart ?? a.suggestedDecisionAt?.earliest ?? "9999")
      .localeCompare(b.stageStart ?? b.suggestedDecisionAt?.earliest ?? "9999")) });
  }
  const visibleGroups = groups.filter(group => group.points.length > 0);
  const [listRoot, listCols, pager] = useColumnPager(tab);

  function toggle(point: DreamPointCandidate, event: React.ToggleEvent<HTMLDetailsElement>) {
    const key = pointKey(point.source);
    setOpen(event.currentTarget.open ? key : undefined);
    // 展开时才去数这个时点之后有多少条有日期的记录，一条只数一次。
    if (event.currentTarget.open && point.suggestedDecisionAt && !inspecting.current.has(key)) {
      inspecting.current.add(key);
      void inspect({ ...point.source, decisionAt: point.suggestedDecisionAt }).then(
        result => setCoverage(current => ({ ...current, [key]: result.after })),
        () => setCoverage(current => ({ ...current, [key]: null })),
      );
    }
  }

  return <>
    <BookPage page="dpoints" title={t("入梦点")} sub={t("人生里有分岔的时刻，梦从这里开始。")} pager={pager}
      tools={<>
        <button type="button" disabled={discovering} onClick={discover}>{discovering ? t("正在重新发现…") : t("重新发现")}</button>
        <button type="button" onClick={describe}>{t("＋ 描述我的入梦点")}</button>
      </>}>
      <div className="wr">
        {alert}
        <div className="lt sm" role="group" aria-label={t("入梦点来源")}>
          {([["stages", t("按人生阶段")], ["mine", t("我描述的 ${count}", { count: described.length })], ["saved", t("已收藏")], ["ignored", t("已忽略")]] as const).map(([key, label]) =>
            <button type="button" key={key} className={tab === key ? "on" : ""} aria-pressed={tab === key} onClick={() => { setTab(key); setOpen(undefined); }}>{label}</button>)}
        </div>
        {discovering && <p className="book-note" role="status">{t("正在查找有日期的决策和生活记录…")}</p>}
        {discovery !== undefined && !discovering && <p className="book-note" role="status">{discovery ? t("新发现 ${count} 个入梦点", { count: discovery }) : t("这次没有找到新的入梦点。")}</p>}
        <div className="pgs dpts" ref={listRoot} aria-label={t("入梦点")}><div className="cols" ref={listCols}>
          <div className="dlist">
            {loading && !points.length && !described.length ? <p className="book-note" role="status">{t("正在查找入梦点…")}</p> :
            !visibleGroups.length && <div className="dempty">
              <b>{t({ stages: "还没有可自动发现的入梦点", mine: "你还没有描述过入梦点", saved: "还没有收藏的入梦点", ignored: "还没有忽略的入梦点" }[tab])}</b>
              {tab === "stages" || tab === "mine" ? <button type="button" className="btn" onClick={describe}>{t("描述一个入梦点")}</button> : null}
            </div>}
            {visibleGroups.map((group, index) => <section key={group.title ?? `group-${index}`} aria-label={group.title}>
              {group.title && <h4 className="gh">{group.title}</h4>}
              {group.points.map(point => {
                const key = pointKey(point.source);
                const sourcePageId = "pageId" in point.source ? point.source.pageId : undefined;
                const count = runs.filter(run => pointKey(run.point.source) === key).length;
                const preference = preferences[key];
                const newlyFound = point.fresh || fresh.includes(key);
                const isOpen = open === key;
                return <details key={key} className="dpt" open={isOpen} onToggle={event => toggle(point, event)}>
                  <summary className={`pt${isOpen ? " on" : ""}`}>
                    <span><b>{point.title}</b><small title={point.reason}>{point.suggestedDecisionAt?.earliest ?? t("时间待确认")}{point.reason ? " · " + point.reason : ""}</small></span>
                    <span className="dst">{newlyFound ? t("新发现") : count ? t("梦过 ${count} 次", { count }) : point.source.kind === "self-described" ? t("你的自述") : t("人生记录")}</span>
                  </summary>
                  <div className="pb fade">
                    {point.notes?.actualChoice && <div className="kv"><i>{t("实际选择")}</i><span>{point.notes.actualChoice}</span></div>}
                    {point.notes?.aftermath && <div className="kv"><i>{t("后来")}</i><span>{point.notes.aftermath}</span></div>}
                    {point.reason && <div className="kv"><i>{t("发现依据")}</i><span>{point.reason}</span></div>}
                    {typeof coverage[key] === "number" && <div className="kv"><i>{t("可核对程度")}</i><span>{coverage[key] ? t("入梦后有 ${count} 条有日期的记录", { count: coverage[key]! }) : t("入梦后暂无有日期的记录")}</span></div>}
                    <div className="dact">
                      <button type="button" className="btn red" onClick={() => choose(point)}>{t("从这里入梦")}</button>
                      {preference === "ignored" ? <button type="button" disabled={busy} onClick={() => prefer(key, null)}>{t("恢复入梦点")}</button> : <>
                        <button type="button" disabled={busy} aria-pressed={preference === "saved"} onClick={() => prefer(key, preference === "saved" ? null : "saved")}>{preference === "saved" ? t("取消收藏入梦点") : t("收藏入梦点")}</button>
                        {point.source.kind !== "self-described" && <button type="button" disabled={busy} onClick={() => prefer(key, "ignored")}>{t("这不是分岔，忽略")}</button>}
                      </>}
                      {sourcePageId && <button type="button" className="btn" onClick={() => setPeek(sourcePageId)}>{t("查看原始依据")}</button>}
                      {point.source.kind === "conversation" && <Link className="btn" to={`/conversation?detached=true&run=${encodeURIComponent(point.source.pointId)}`}>{t("查看原对话")}</Link>}
                    </div>
                  </div>
                </details>;
              })}
            </section>)}
          </div>
        </div></div>
      </div>
    </BookPage>
    {peek && <PagePeek pageId={peek} returnTo={{ returnTo: "/dreams/points", returnLabel: t("返回入梦点") }} onClose={() => setPeek(undefined)} />}
  </>;
}
