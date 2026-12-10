import { Link, useNavigate } from "react-router-dom";
import { photoAssetUrl, type PhotoMemory, type SourceImportBatch, type VaultInfo, type WikiPageSummary } from "@the-way-here/shared";
import { useApi } from "../../shared/use-api";
import { useDemoLabels, useI18n } from "../../shared/i18n";
import { BookFooter, BookNoticeRow } from "../../shared/book/BookPage";
import { useBookTurn } from "../../shared/book/turn";
import { SearchLine } from "../knowledge/SearchResults";
import { recordLink } from "../sources/BookRecords";
import { bookRecords, recordKindNames, recordKinds, recordTitle } from "../sources/book-records";
import { bookPageById, type BookPageId } from "../../shared/book/registry";
import { volumeLabel } from "../../shared/book/volume";
import { PageAgentContext } from "../desktop/InspectorContext";

/** 目录里的条目，次序与设计稿一致；small 的是缩进一层的子页。 */
const entries: ReadonlyArray<{ page: BookPageId; note?: string; small?: boolean }> = [
  { page: "now", note: "随手记一笔，看看今天的你" },
  { page: "talks", note: "从你的记录里长出来的几个问题" },
  { page: "logs", note: "日记、照片与账单，都是原始材料" },
  { page: "know", note: "整理出来的主线、阶段与人" },
  { page: "insight", small: true },
  { page: "timeline", small: true },
  { page: "letters", small: true },
  { page: "people", small: true },
  { page: "dream", note: "描述一个想重新选择的时刻，梦从这里开始" },
  { page: "dpoints", small: true },
  { page: "dins", small: true },
];

export function TableOfContents({ revision }: { revision: number }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const { data: vault } = useApi<VaultInfo>("/api/vault", revision);
  const { data: records } = useApi<WikiPageSummary[]>("/api/pages?sources=true", revision);
  const navigate = useNavigate();
  const turn = useBookTurn();
  const { data: batches } = useApi<SourceImportBatch[]>("/api/imports", revision);
  const latest = batches?.filter((batch) => batch.channel === "photos" && batch.files.length).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const photoRecord = latest ? records?.find((item) => item.relativePath.endsWith(latest.files[0]!.storedPath)) : undefined;
  const photoId = photoRecord?.id;
  const { data: memory } = useApi<PhotoMemory>(latest && vault ? `/api/photo-memories/${encodeURIComponent(latest.id)}?knowledgeBaseId=${encodeURIComponent(vault.knowledgeBaseId)}` : "", revision);
  const libraries = vault?.knowledgeBases ?? [];
  const photo = memory?.photos[0];
  function go(to: string) {
    if (turn) turn("forward", () => navigate(to)); else navigate(to);
  }
  const index = Math.max(0, libraries.findIndex((item) => item.id === vault?.knowledgeBaseId));
  // 目录里「生活记录」一行写各类各有几篇，和设计稿一样。
  const counts: Partial<Record<(typeof recordKinds)[number], number>> = {};
  for (const record of bookRecords(records)) counts[record.kind] = (counts[record.kind] ?? 0) + 1;
  const shownKinds = recordKinds.filter((kind) => counts[kind]);
  const logsNote = records && shownKinds.length
    ? `${shownKinds.map((kind) => `${t(recordKindNames[kind])} ${counts[kind]}`).join(" · ")}${t("，都是原始材料")}`
    : t("日记、照片与账单，都是原始材料");
  return <>
    <div className="in toc">
      <BookNoticeRow />
      <div className="toc-l">
        <div className="eyebrow">THE WAY HERE · {volumeLabel(index)}</div>
        <h1 className="big">{t("我的")}<br />{t("人生笔记")}</h1>
        <i className="rule" aria-hidden="true" />
        <p className="lede">{t("把每天的生活记下来，替你记住，也帮你慢慢读懂自己。")}</p>
        <div className="toc-find"><SearchLine initial="" submit={(value) => { if (value) go(`/search?q=${encodeURIComponent(value)}`); }} /></div>
        {photo && vault && photoId ? <Link className="polaroid" to={recordLink(photoId, "photos")} aria-label={t("最近的照片：${title}", { title: photoRecord ? recordTitle(demo.title(photoRecord.title)) : "" })}>
          <span className="tape b" aria-hidden="true" />
          <img src={photoAssetUrl(vault.knowledgeBaseId, memory!.id, photo.id)} alt={photoRecord ? recordTitle(demo.title(photoRecord.title)) : ""} />
          {photoRecord ? <figcaption>{recordTitle(demo.title(photoRecord.title))}</figcaption> : null}
        </Link> : null}
        {records ? <div className="tally">{t("已记")}{"\u3000"}<b>{records.length}</b>{"\u3000"}{t("篇")}</div> : null}
      </div>
      <nav className="toc-r" aria-label={t("目录")}>
        <div className="cap">{t("目\u3000录")}</div>
        {entries.map((entry) => {
          const page = bookPageById(entry.page);
          if (!page?.to) return null;
          return <Link key={entry.page} className={`ti${entry.small ? " s" : ""}`} to={page.to} data-toc={page.id}>
            <span className="l"><span className="nm">{t(entry.page === "dins" ? "已收藏的洞察" : page.label)}</span><span className="ld" aria-hidden="true" /><span className="pn">{page.folio}</span></span>
            {entry.note || entry.page === "logs" ? <span className="ds">{entry.page === "logs" ? logsNote : t(entry.note ?? "")}</span> : null}
          </Link>;
        })}
      </nav>
    </div>
    <BookFooter page="toc" />
    <PageAgentContext context={{ scope: t("目录"), title: t("目录"), summary: t("整本笔记的目录，按页码排着。"), defaultMode: "read", suggestions: [] }} />
  </>;
}
