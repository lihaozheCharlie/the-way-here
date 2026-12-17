import { useNavigate } from "react-router-dom";
import type { VaultInfo } from "@the-way-here/shared";
import { BookPage } from "../../shared/book/BookPage";
import { ChapterCatalog } from "../../shared/book/ChapterCatalog";
import { useBookTurn } from "../../shared/book/turn";
import { bookPageById } from "../../shared/book/registry";
import { useApi } from "../../shared/use-api";
import { useI18n } from "../../shared/i18n";
import { PageAgentContext } from "../desktop/InspectorContext";

/**
 * 已有理解这一章从目录开始：四个小节各一行，写着里面有几条、在第几页。点一行翻到那个小节自己的目录。
 */
export function BookKnow({ revision }: { revision: number }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const turn = useBookTurn();
  const { data: vault, loading, error } = useApi<VaultInfo>("/api/vault", revision);

  const counts = vault?.categories;
  const lifeCount = (counts?.["life-stages"] || 0) + (counts?.events || 0);
  const sections = [
    { id: "insight", name: "理解自己", desc: t("主线、循环、现实系统、思维模型") },
    { id: "timeline", name: "人生轨迹", desc: t("${count} 个阶段与转折", { count: lifeCount }) },
    { id: "letters", name: "近况回信", desc: t("${count} 封回信，可按时间或主题读", { count: counts?.letters || 0 }) },
    { id: "people", name: "人与世界", desc: t("人物目录，关系网络") },
  ] as const;
  const title = t("已有理解");
  const sub = t("整理出来的主线、阶段与人");

  if (loading || error || !vault) return <BookPage page="know" title={title} sub={sub}>
    <div className="wr"><p className="book-note" role={error ? "alert" : "status"}>{error ? t("这一页暂时读不出来，请刷新重试。") : t("正在把整理出的理解摊开…")}</p></div>
  </BookPage>;

  return <>
    <BookPage page="know" title={title} sub={sub}>
      <div className="wr">
        <ChapterCatalog label={title} groups={[{ key: "know", entries: sections.map((section) => {
          const page = bookPageById(section.id);
          return { key: section.id, page: page?.id, label: t(section.name), note: section.desc, to: page?.to, pick: page ? () => (turn ? turn("forward", () => navigate(page.to!)) : navigate(page.to!)) : undefined };
        }) }]} />
      </div>
    </BookPage>
    <PageAgentContext context={{
      scope: title,
      title: t("已有理解总览"),
      summary: t("当前有 ${pageCount} 条已有理解，来自 ${sourceCount} 份生活记录。", { pageCount: vault.pageCount, sourceCount: vault.sourceCount }),
      defaultMode: "read",
      suggestions: [t("当前哪些理解证据最充分，哪些地方还需要我亲自补充？"), t("结合最近更新的内容，现在最值得继续聊什么？")],
    }} />
  </>;
}
