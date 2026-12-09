import { Link } from "react-router-dom";
import type { WikiPage } from "@the-way-here/shared";
import { BookOverlay } from "../../shared/book/BookOverlay";
import { PagerMore } from "../../shared/book/BookPage";
import { useColumnPager } from "../../shared/book/paging";
import { documentHeadingPrefix, MarkdownBody } from "../../shared/markdown";
import { apiPageHref, pageHref } from "../../shared/routing";
import { useApi } from "../../shared/use-api";
import { useDemoLabels, useI18n } from "../../shared/i18n";

type BookPageReaderProps = {
  pageId: string;
  revision: number;
  /** 标题上方的一行小注：这条线索是从哪里点开的。 */
  note?: string;
  onClose: () => void;
};

/** 页内浮层里读一篇 wiki 原文：正文像书页一样分栏，底部给一个打开完整页面的入口。 */
export function BookPageReader({ pageId, revision, note, onClose }: BookPageReaderProps) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const { data, loading, error } = useApi<WikiPage>(pageId ? apiPageHref(pageId) : "", revision);
  const [root, cols, pager] = useColumnPager(pageId);
  return <BookOverlay
    note={note}
    title={data ? demo.title(data.title) : t("正在打开…")}
    onClose={onClose}
    footer={<Link className="btn" to={pageHref(pageId)} onClick={onClose}>{t("打开完整页面")} ›</Link>}>
    <div className="pgs ovp" ref={root}><div className="cols ovr" ref={cols}>
      {loading ? <p className="book-note" role="status">{t("正在读取这一页…")}</p> : null}
      {!loading && (error || !data) ? <p className="book-note" role="alert">{error ? t(error) : t("这一页暂时读不出来，请刷新重试。")}</p> : null}
      {data ? <MarkdownBody headingPrefix={documentHeadingPrefix(data.id)}>{data.renderedMarkdown}</MarkdownBody> : null}
    </div></div>
    <PagerMore pager={pager} className="ovp" />
  </BookOverlay>;
}
