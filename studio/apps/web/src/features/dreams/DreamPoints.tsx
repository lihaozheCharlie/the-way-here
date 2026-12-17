import { useState } from "react";
import type { DreamPointCandidate, DreamRunListItem } from "@the-way-here/shared";
import { BookPage } from "../../shared/book/BookPage";
import { ChapterCatalog, type CatalogEntry, type CatalogGroup } from "../../shared/book/ChapterCatalog";
import { useColumnPager } from "../../shared/book/paging";
import { useI18n } from "../../shared/i18n";
import { dreamPointGroups, pointKey } from "./dream-model";

type Tab = "stages" | "mine" | "saved" | "ignored";

/**
 * 入梦点是梦的目录。按人生阶段看时，阶段名是组标题，它本身也是能入梦的一行，下面是阶段里的几个时刻。
 * 点一行翻过去就是入梦准备；收藏、忽略、看原始依据都在准备页的页眉上。
 */
export function DreamPoints({ points, described, runs, fresh, discovering, discovery, choose, describe, discover, preferences, loading, alert, initialTab }: {
  points: DreamPointCandidate[]; described: DreamPointCandidate[]; runs: DreamRunListItem[]; fresh: string[];
  discovering: boolean; discovery?: number; choose: (point: DreamPointCandidate) => void; describe: () => void; discover: () => void;
  preferences: Record<string, "saved" | "ignored">; loading?: boolean;
  alert?: React.ReactNode; initialTab?: string;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>(initialTab === "mine" ? "mine" : "stages");
  const stages = tab === "stages";
  const ignored = (point: DreamPointCandidate) => preferences[pointKey(point.source)] === "ignored";
  const shown = stages ? points : tab === "mine" ? described : [...points, ...described].filter(point => preferences[pointKey(point.source)] === tab);
  // 这一条的状态：刚发现的、梦过几次的、自己描述的，或者来自人生记录。
  const stateOf = (point: DreamPointCandidate) => {
    const key = pointKey(point.source);
    const count = runs.filter(run => pointKey(run.point.source) === key).length;
    if (point.fresh || fresh.includes(key)) return t("新发现");
    if (count) return t("梦过 ${count} 次", { count });
    return point.source.kind === "self-described" ? t("你的自述") : t("人生记录");
  };
  const dateOf = (point: DreamPointCandidate) => point.suggestedDecisionAt?.earliest ?? t("时间待确认");
  const entryOf = (point: DreamPointCandidate): CatalogEntry => ({
    key: pointKey(point.source), label: point.title, pick: () => choose(point), meta: stateOf(point),
    note: `${dateOf(point)}${point.reason ? ` · ${point.reason}` : ""}`,
  });
  const groups: CatalogGroup[] = stages
    ? dreamPointGroups(points).map((group): CatalogGroup => {
      const stage = group.stage && !ignored(group.stage) ? group.stage : undefined;
      return {
        key: group.key,
        heading: stage ? <button type="button" className="cc-pick" data-entry onClick={() => choose(stage)}>{group.title}</button> : group.title,
        note: stage ? `${t("入梦点 ${date}", { date: dateOf(stage) })}${stage.fresh || fresh.includes(pointKey(stage.source)) || runs.some(run => pointKey(run.point.source) === pointKey(stage.source)) ? ` · ${stateOf(stage)}` : ""}` : undefined,
        entries: group.points.filter(point => !ignored(point)).map(entryOf),
      };
    }).filter(group => group.entries.length || typeof group.heading !== "string")
    : [{ key: tab, entries: [...shown].sort((a, b) => (a.stageStart ?? a.suggestedDecisionAt?.earliest ?? "9999").localeCompare(b.stageStart ?? b.suggestedDecisionAt?.earliest ?? "9999")).map(entryOf) }];
  const [listRoot, listCols, pager] = useColumnPager(tab);
  const empty = loading && !points.length && !described.length ? <p className="book-note" role="status">{t("正在查找入梦点…")}</p>
    : <div className="dempty"><b>{t({ stages: "还没有可自动发现的入梦点", mine: "你还没有描述过入梦点", saved: "还没有收藏的入梦点", ignored: "还没有忽略的入梦点" }[tab])}</b></div>;
  const count = (key: Tab) => key === "stages" ? points.length : key === "mine" ? described.length : [...points, ...described].filter(point => preferences[pointKey(point.source)] === key).length;

  return <BookPage page="dpoints" title={t("入梦点")} sub={t("人生里有分岔的时刻，梦从这里开始。")} pager={pager}
    tools={<>
      <button type="button" disabled={discovering} onClick={discover}>{discovering ? t("正在重新发现…") : t("重新发现")}</button>
      <button type="button" onClick={describe}>{t("＋ 描述我的入梦点")}</button>
    </>}>
    <div className="wr has-fold points-catalog">
      {alert}
      {(discovering || discovery !== undefined) && <p className="book-note" role="status">{discovering ? t("正在查找有日期的决策和生活记录…")
        : discovery ? t("新发现 ${count} 个入梦点", { count: discovery }) : t("这次没有找到新的入梦点。")}</p>}
      <div className="fold" role="group" aria-label={t("入梦点来源")}>
        {([["stages", "按人生阶段", true], ["mine", "我描述的 ${count}", false], ["saved", "已收藏", true], ["ignored", "已忽略", true]] as const).map(([key, label, tally]) =>
          <button type="button" key={key} className={tab === key ? "on" : ""} aria-pressed={tab === key} onClick={() => setTab(key)}>{t(label, { count: count(key) })}{tally ? <small>{count(key) || ""}</small> : null}</button>)}
      </div>
      <ChapterCatalog label={t("入梦点")} pager={[listRoot, listCols, pager]} groups={groups} empty={empty} />
    </div>
  </BookPage>;
}
