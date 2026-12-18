import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { WikiPageSummary } from "@the-way-here/shared";
import { BookPage } from "../../shared/book/BookPage";
import { ChapterCatalog, type CatalogEntry, type CatalogGroup } from "../../shared/book/ChapterCatalog";
import { useColumnPager } from "../../shared/book/paging";
import { useBookTurn } from "../../shared/book/turn";
import { graphCategoryNames } from "../../shared/categories";
import { pageHref } from "../../shared/routing";
import { useApi } from "../../shared/use-api";
import { shownDemoRecord, useDemoLabels, useI18n } from "../../shared/i18n";
import { PageAgentContext } from "../desktop/InspectorContext";
import { recordTitle } from "../sources/book-records";

/** Same heading, path, and excerpt overlay as the Life records row. */
export function searchShown(demo: ReturnType<typeof useDemoLabels>, page: Pick<WikiPageSummary, "title" | "relativePath" | "excerpt" | "externalSource">, libraryId?: string | null) {
  return shownDemoRecord(libraryId === undefined ? demo.libraryId : libraryId, demo.locale, page);
}

export function SearchLine({ initial, submit }: { initial: string; submit: (value: string) => void }) {
  const { t } = useI18n();
  const [value, setValue] = useState(initial);
  return <form className="sx" role="search" onSubmit={(event) => { event.preventDefault(); submit(value.trim()); }}>
    <input aria-label={t("在笔记里找")} placeholder={t("想找什么？")} value={value} onChange={(event) => setValue(event.target.value)} />
  </form>;
}

export function SearchResults({ revision, libraryId }: { revision: number; libraryId?: string | null }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const navigate = useNavigate();
  const turn = useBookTurn();
  const [params, setParams] = useSearchParams();
  const query = params.get("q") || "";
  const { data, loading, error } = useApi<WikiPageSummary[]>(query ? `/api/search?q=${encodeURIComponent(query)}` : "", revision);
  const knowledge = (data || []).filter((page) => !page.isSource);
  const sources = (data || []).filter((page) => page.isSource);
  const [listRoot, listCols, pager] = useColumnPager(query);
  const count = data?.length ?? 0;

  function go(to: string) {
    if (turn) turn("forward", () => navigate(to)); else navigate(to);
  }
  // 结果和其他目录一样的行：名字、点线、小注；上面按「已有理解」「生活记录」分组。
  const entryOf = (page: WikiPageSummary, meta?: string): CatalogEntry => {
    const shown = searchShown(demo, page, libraryId);
    const to = pageHref(page.id);
    return { key: page.id, to, label: recordTitle(shown.title.replace(/\.md$/i, "")), meta, note: shown.excerpt, title: shown.path, pick: () => go(to) };
  };
  const groups: CatalogGroup[] = [
    { key: "knowledge", heading: t("已有理解"), note: t("${count} 条", { count: knowledge.length }), entries: knowledge.map((page) => entryOf(page, t(graphCategoryNames[page.category] || page.category))) },
    { key: "sources", heading: t("生活记录"), note: t("${count} 条", { count: sources.length }), entries: sources.map((page) => entryOf(page)) },
  ];
  const empty = !query ? <p className="book-note">{t("想找什么，就写在上面的线上。")}</p>
    : loading ? <p className="book-note" role="status">{t("正在找…")}</p>
    : error || !data ? <p className="book-note" role="alert">{error ? t(error) : t("搜索暂时不可用，请刷新重试。")}</p>
    : <p className="book-note">{t("没有找到。换一个词试试。")}</p>;

  return <>
    <BookPage page="search" title={t("找一找")} sub={query ? t("“${query}”　找到 ${count} 项", { query, count }) : t("记过的、想明白的，都在这里找。")}
      pager={count > 0 ? pager : undefined}>
      <div className="wr search-wr">
        <SearchLine key={query} initial={query} submit={(value) => setParams(value ? { q: value } : {})} />
        <div className="search-list">
          <ChapterCatalog label={t("找一找")} pager={[listRoot, listCols, pager]} groups={groups} empty={empty} />
        </div>
      </div>
    </BookPage>
    <PageAgentContext context={{ scope: t("找一找"), title: query ? `“${query}”` : t("找一找"), summary: t("在整理出来的理解和生活记录里找。"), defaultMode: "read", suggestions: [] }} />
  </>;
}
