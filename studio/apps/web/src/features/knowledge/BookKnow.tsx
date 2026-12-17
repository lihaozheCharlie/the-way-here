import { useState } from "react";
import { useNavigate } from "react-router-dom";
import type { SectionedPageView, StructuredCard, VaultInfo, WikiPageSummary } from "@the-way-here/shared";
import { BookPage } from "../../shared/book/BookPage";
import { useBookTurn } from "../../shared/book/turn";
import { bookPageById } from "../../shared/book/registry";
import { useApi } from "../../shared/use-api";
import { useDemoLabels, useI18n } from "../../shared/i18n";
import { PageAgentContext } from "../desktop/InspectorContext";
import { insightCardDetail, insightExcerpt, insightSectionText, cycleRows, cycleSegments, mentalModelPanels, presentedCard, presentedModel } from "../../features/overview/insights-model";
import { shownTags } from "./BookInsight";
import { resolveThinkingModels } from "./thinking-models";

export function BookKnow({ revision }: { revision: number }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const navigate = useNavigate();
  const turn = useBookTurn();
  const [loopOpen, setLoopOpen] = useState(false);
  const [mtab, setMtab] = useState<"summary" | "calibration">("summary");
  const { data: vault, loading, error } = useApi<VaultInfo>("/api/vault", revision);
  const { data: pages, error: pagesError, refreshError: pagesRefreshError } = useApi<WikiPageSummary[]>("/api/pages?sources=false", revision);
  const lines = useApi<StructuredCard[]>("/api/views/cards/personal-lines", revision);
  const cycles = useApi<StructuredCard[]>("/api/views/cards/cycles", revision);
  const systems = useApi<StructuredCard[]>("/api/views/cards/systems", revision);
  const legacyModels = useApi<SectionedPageView>("/api/views/mental-models", revision);
  const modelCards = useApi<StructuredCard[]>("/api/views/cards/mental-models", revision);

  function go(to: string) {
    if (turn) turn("forward", () => navigate(to));
    else navigate(to);
  }
  function insightTo(kind: string, item?: string): string {
    const params = new URLSearchParams({ it: kind });
    if (item) params.set("item", item);
    return `/insights?${params}`;
  }

  const counts = vault?.categories;
  const selfCount = (counts?.["personal-lines"] || 0) + (counts?.cycles || 0) + (counts?.systems || 0) + (counts?.["mental-models"] || 0);
  const lifeCount = (counts?.["life-stages"] || 0) + (counts?.events || 0);
  const letterCount = counts?.letters || 0;
  const peopleCount = (counts?.entities || 0) + (counts?.["relationship-roles"] || 0);
  const subpages = [
    { id: "insight", to: "/insights", name: "理解自己", desc: t("主线、循环、现实系统、思维模型　${count} 条", { count: selfCount }) },
    { id: "timeline", to: "/timeline", name: "人生轨迹", desc: t("${count} 个阶段与转折", { count: lifeCount }) },
    { id: "letters", to: "/letters", name: "近况回信", desc: t("${count} 封回信，可按时间或主题读", { count: letterCount }) },
    { id: "people", to: "/relationships", name: "人与世界", desc: t("${count} 位人物，关系网络", { count: peopleCount }) },
  ];
  const knowCategories = new Set(["personal-lines", "cycles", "systems", "mental-models", "life-stages", "events", "letters", "entities", "relationship-roles"]);
  const updates = (pages || []).filter((page) => knowCategories.has(page.category) && !page.title.includes("总览"))
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt)).slice(0, 2);

  // 演示库的英文界面用种子文档的对应小节；其余知识库直接用卡片自带的小节。
  const present = (card: StructuredCard) => presentedCard(card, demo);
  const line = lines.data?.map(present)[0];
  const linePage = pages?.find((page) => page.id === line?.id);
  const cycle = cycles.data?.map(present)[0];
  const systemList = (systems.data || []).map(present);
  const model = resolveThinkingModels(modelCards.data, legacyModels.data)[0];
  const modelCard = model ? presentedModel(model, modelCards.data, demo) : undefined;
  const modelPanels = modelCard ? mentalModelPanels(modelCard.sections.map((section) => `${section.heading}\n${section.body}`).join("\n\n")) : undefined;

  if (loading) {
    return <BookPage page="know" title={t("已有理解")} sub={t("整理出来的主线、阶段与人")}>
      <div className="wr"><p className="book-note" role="status">{t("正在把整理出的理解摊开…")}</p></div>
    </BookPage>;
  }
  if (error || !vault) {
    return <BookPage page="know" title={t("已有理解")} sub={t("整理出来的主线、阶段与人")}>
      <div className="wr"><p className="book-note" role="alert">{error ? t("这一页暂时读不出来，请刷新重试。") : t("暂时无法读取知识库，请刷新重试。")}</p></div>
    </BookPage>;
  }

  const digestTitle = (card?: StructuredCard) => card ? (demo.heading(card.id, card.excerpt) || demo.title(card.title)) : "";
  const modelTitle = model ? (demo.heading(model.key, model.excerpt) || demo.title(model.title)) : "";

  return <>
    <BookPage page="know" title={t("已有理解")} sub={t("整理出来的主线、阶段与人")}>
      <div className="wr know-home">
        <div className="os">{t("个人操作系统")}</div>
        <div className="osx">{t("把主线、循环、现实系统和思维模型收在一页，随时回来看。")}</div>
        <div className="kcol">
          <div className="kl">
            <div className="pencil-note know-side-note">{t("子目录")}</div>
            {subpages.map((sub) => <button key={sub.id} type="button" className="ksub" data-to={sub.to} onClick={() => go(sub.to)}>
              <span className="l"><b>{t(sub.name)}</b><span className="ld" aria-hidden="true" /><i>{t("第 ${page} 页", { page: bookPageById(sub.id as "insight")?.folio ?? "" })}</i></span>
              <small>{sub.desc}</small>
            </button>)}
            <div className="upd2">
              {pagesError || pagesRefreshError ? <div role="alert">{t("最近更新暂时读不出来。")}</div> : null}
              {!pagesError && !pagesRefreshError && updates.map((page) => <div key={page.id}>
                {t("${date}　${title}", { date: page.modifiedAt.slice(0, 10), title: demo.heading(page.relativePath, page.excerpt) || demo.title(page.title) })}
              </div>)}
              {!pagesError && !pagesRefreshError && !updates.length ? <div>{t("这些理解还在慢慢生长，更新后会记在这里。")}</div> : null}
            </div>
          </div>
          <div className="kr">
            <div className="dg">
              <div className="dgh"><span className="pencil-note">{t("个人主线")}</span>
                {line ? <button type="button" className="lk" onClick={() => go(insightTo("line", line.id))}>{t("查看全部")} ›</button> : null}</div>
              {line ? <>
                <div className="dgt">{digestTitle(line)}</div>
                <p className="dgx">{insightExcerpt(insightCardDetail(line, ["核心判断", "Core judgment"]), 110)}</p>
                {linePage?.tags?.length ? <TagSummary tags={linePage.tags} title={line.title} limit={2} /> : null}
              </> : <p className="dgx">{lines.loading ? t("正在读取…") : t("还没有形成个人主线。记下几段经历之后，这里会长出来。")}</p>}
            </div>
            <div className="dg">
              <div className="dgh"><span className="pencil-note">{t("反复循环")}</span>
                {cycle ? <button type="button" className="lk" onClick={() => go(insightTo("loop", cycle.id))}>{t("查看全部")} ›</button> : null}</div>
              {cycle ? <>
                <div className="dgt">{digestTitle(cycle)}</div>
                <button type="button" className="lk sm" aria-expanded={loopOpen} onClick={() => setLoopOpen((value) => !value)}>{loopOpen ? t("收起循环") : t("展开循环")}</button>
                {loopOpen
                  ? <div className="loop-rows">{cycleRows(cycle).map(([label, text]) => <div key={label} className="kv"><i>{t(label)}</i><span>{text}</span></div>)}</div>
                  : <p className="dgx">{t("${flow}", { flow: cycleSegments(cycle).join(" → ") })}</p>}
              </> : <p className="dgx">{cycles.loading ? t("正在读取…") : t("还没有形成反复循环。")}</p>}
            </div>
            <div className="dg">
              <div className="dgh"><span className="pencil-note">{t("现实系统")}</span>
                {systemList.length ? <button type="button" className="lk" onClick={() => go(insightTo("sys", systemList[0]!.id))}>{t("查看全部")} ›</button> : null}</div>
              {systemList.length ? <>
                <div className="dgt">{t("${names}", { names: systemList.map((system) => digestTitle(system)).join(" · ") })}</div>
                <p className="dgx">{insightExcerpt(insightSectionText(systemList[0]!, "定义") || systemList[0]!.sections[0]?.body || systemList[0]!.excerpt, 96)}</p>
              </> : <p className="dgx">{systems.loading ? t("正在读取…") : t("还没有整理出现实系统。")}</p>}
            </div>
            <div className="dg">
              <div className="dgh"><span className="pencil-note">{t("思维模型")}</span>
                {model ? <button type="button" className="lk" onClick={() => go(insightTo("model", model.key))}>{t("查看全部")} ›</button> : null}</div>
              {model && modelPanels ? <>
                <div className="dgt">{modelTitle}</div>
                <div className="mtab" role="group" aria-label={t("思维模型查看方式")}>
                  <button type="button" className={mtab === "summary" ? "on" : ""} aria-pressed={mtab === "summary"} onClick={() => setMtab("summary")}>{t("摘要")}</button>
                  <button type="button" className={mtab === "calibration" ? "on" : ""} aria-pressed={mtab === "calibration"} onClick={() => setMtab("calibration")}>{t("校准")}</button>
                </div>
                <p className="dgx">{insightExcerpt(mtab === "summary" ? modelPanels.summary : modelPanels.calibration, 110)}</p>
              </> : <p className="dgx">{modelCards.loading || legacyModels.loading ? t("正在读取…") : t("还没有形成思维模型。先记录一段经历，再和 AI 一起整理。")}</p>}
            </div>
          </div>
        </div>
      </div>
    </BookPage>
    <PageAgentContext context={{
      scope: t("已有理解"),
      title: t("已有理解总览"),
      summary: t("当前有 ${pageCount} 条已有理解，来自 ${sourceCount} 份生活记录。", { pageCount: vault.pageCount, sourceCount: vault.sourceCount }),
      defaultMode: "read",
      suggestions: [t("当前哪些理解证据最充分，哪些地方还需要我亲自补充？"), t("结合最近更新的内容，现在最值得继续聊什么？")],
    }} />
  </>;
};

export function TagSummary({ tags, title = "", limit = 3 }: { tags: string[]; title?: string; limit?: number }) {
  const demo = useDemoLabels();
  const uniqueTags = shownTags([...new Set(tags)], title);
  return <div className="digest-tags">
    {uniqueTags.slice(0, limit).map((tag) => <span key={tag} className="chip">{demo.tag(tag)}</span>)}
    {uniqueTags.length > limit && <details>
      <summary className="lk sm">+{uniqueTags.length - limit}</summary>
      <div>{uniqueTags.slice(limit).map((tag) => <span key={tag} className="chip">{demo.tag(tag)}</span>)}</div>
    </details>}
  </div>;
}
