import { Link } from "react-router-dom";
import { useCallback, useEffect, useRef, useState } from "react";
import type { WikiPage, WikiPageSummary } from "@the-way-here/shared";
import { BookOverlay } from "../../shared/book/BookOverlay";
import { PagerMore } from "../../shared/book/BookPage";
import { useColumnPager } from "../../shared/book/paging";
import { documentHeadingPrefix, MarkdownBody } from "../../shared/markdown";
import { apiPageHref, pageHref } from "../../shared/routing";
import { PagePreviewContextProvider } from "../../shared/page-preview";
import { useApi } from "../../shared/use-api";
import { useDemoLabels, useI18n } from "../../shared/i18n";
import { editableMarkdownDocument } from "../../shared/document-model";
import { recordLink } from "../sources/BookRecords";

type BookPageReaderProps = {
  pageId: string;
  revision: number;
  note?: string;
  onClose: () => void;
};

export function BookPageReader({ pageId, revision, note, onClose }: BookPageReaderProps) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const [stack, setStack] = useState<string[]>(() => [pageId]);
  const rootProp = useRef(pageId);
  if (rootProp.current !== pageId) {
    rootProp.current = pageId;
    setStack([pageId]);
  }
  const currentId = stack[stack.length - 1] || pageId;
  const { data, loading, error } = useApi<WikiPage>(currentId ? apiPageHref(currentId) : "", revision);
  const { data: records, loading: listing } = useApi<WikiPageSummary[]>(currentId ? "/api/pages?sources=true" : "", revision);
  const [root, cols, pager] = useColumnPager(currentId);
  const lastFocusedId = useRef(currentId);
  useEffect(() => {
    if (lastFocusedId.current === currentId) return;
    lastFocusedId.current = currentId;
    root.current?.focus({ preventScroll: true });
    const overlay = root.current?.closest<HTMLElement>(".ovl");
    if (overlay) overlay.scrollTop = 0;
  }, [currentId, root]);
  const push = useCallback((id: string) => setStack((items) => [...items, id]), []);
  const pop = useCallback(() => setStack((items) => items.length > 1 ? items.slice(0, -1) : items), []);
  // 事件、循环这些整理页自己不是记录，它链回去的那一篇才是；没有链回记录的只能打开它自己。
  // 这一页和生活记录清单都读回来，纸脚上有没有「在生活记录中打开」才定得下来，在那之前纸脚标着还在忙。
  const recordId = !data ? undefined
    : data.isSource ? data.id
      : data.outgoingLinks.find((link) => link.resolvedId && records?.some((record) => record.id === link.resolvedId))?.resolvedId;
  return <BookOverlay
    note={note}
    title={data ? demo.title(data.title) : t("正在打开…")}
    onClose={onClose}
    busy={loading || listing}
    footer={<>
      {stack.length > 1 ? <button type="button" className="lk book-overlay-back" onClick={pop}>‹ {t("上一篇")}</button> : null}
      {recordId ? <Link className="btn" to={recordLink(recordId, "all")} onClick={onClose}>{t("在生活记录中打开")} ›</Link> : null}
      <Link className={recordId ? "lk" : "btn"} to={pageHref(currentId)} onClick={onClose}>{t("打开完整页面")} ›</Link>
    </>}>
    <div className="pgs ovp" ref={root} tabIndex={-1}><div className="cols ovr" ref={cols}>
      {loading ? <p className="book-note" role="status">{t("正在读取这一页…")}</p> : null}
      {!loading && (error || !data) ? <p className="book-note" role="alert">{error ? t(error) : t("这一页暂时读不出来，请刷新重试。")}</p> : null}
      {data ? <PagePreviewContextProvider value={push}><MarkdownBody headingPrefix={documentHeadingPrefix(data.id)}>{editableMarkdownDocument(data.renderedMarkdown, true).body}</MarkdownBody></PagePreviewContextProvider> : null}
    </div></div>
    <PagerMore pager={pager} className="ovp" />
  </BookOverlay>;
}
