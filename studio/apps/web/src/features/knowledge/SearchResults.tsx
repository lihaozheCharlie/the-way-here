import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { WikiPageSummary } from "@the-way-here/shared";
import { BookPage } from "../../shared/book/BookPage";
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

/** 一条找一找的输入线：写在纸的一条横线上，回车去找。 */
export function SearchLine({ initial, submit }: { initial: string; submit: (value: string) => void }) {
  const { t } = useI18n();
  const [value, setValue] = useState(initial);
  return <form className="sx" role="search" onSubmit={(event) => { event.preventDefault(); submit(value.trim()); }}>
    <input aria-label={t("在笔记里找")} placeholder={t("想找什么？")} value={value} onChange={(event) => setValue(event.target.value)} />
  </form>;
}

/** 找一找：在整理出来的理解和生活记录里找。结果像目录一样按类列着，写不下就翻页。 */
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
  const row = (page: WikiPageSummary, kind: string) => {
    const shown = searchShown(demo, page, libraryId);
    const to = pageHref(page.id);
    return <button key={page.id} type="button" data-to={to} title={shown.path} onClick={() => go(to)}>
      <span className="l"><span className="k">{kind}</span><span className="t">{recordTitle(shown.title.replace(/\.md$/i, ""))}</span><span className="ld" aria-hidden="true" /></span>
      <span className="x">{shown.excerpt}</span>
    </button>;
  };

  return <>
    <BookPage page="search" title={t("找一找")} sub={query ? t("“${query}”　找到 ${count} 项", { query, count }) : t("记过的、想明白的，都在这里找。")}
      pager={count > 0 ? pager : undefined}>
      <div className="wr">
        <SearchLine key={query} initial={query} submit={(value) => setParams(value ? { q: value } : {})} />
        <div className="pgs lsl" ref={listRoot}><div className="cols" ref={listCols}><div className="srow">
          {!query ? <p className="book-note">{t("想找什么，就写在上面的线上。")}</p> : null}
          {loading ? <p className="book-note" role="status">{t("正在找…")}</p> : null}
          {!loading && (error || (!data && Boolean(query))) ? <p className="book-note" role="alert">{error ? t(error) : t("搜索暂时不可用，请刷新重试。")}</p> : null}
          {knowledge.length ? <div className="pencil-note sgh">{t("已有理解 · ${count}", { count: knowledge.length })}</div> : null}
          {knowledge.map((page) => row(page, t(graphCategoryNames[page.category] || page.category)))}
          {sources.length ? <div className="pencil-note sgh">{t("生活记录 · ${count}", { count: sources.length })}</div> : null}
          {sources.map((page) => row(page, t("生活记录")))}
          {!loading && !error && query && data && !count ? <p className="book-note">{t("没有找到。换一个词试试。")}</p> : null}
        </div></div></div>
      </div>
    </BookPage>
    <PageAgentContext context={{ scope: t("找一找"), title: query ? `“${query}”` : t("找一找"), summary: t("在整理出来的理解和生活记录里找。"), defaultMode: "read", suggestions: [] }} />
  </>;
}
