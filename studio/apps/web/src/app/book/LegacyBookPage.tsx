import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { BookFooter, BookNoticeRow } from "../../shared/book/BookPage";
import { bookPageAt, bookParent } from "../../shared/book/registry";
import { useI18n } from "../../shared/i18n";

/** 还没改成手记样式的旧页面：先原样放进书页，带上返回和页码；内容多了在页内滚动。 */
export function LegacyBookPage({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const location = useLocation();
  const page = bookPageAt(location.pathname, location.search);
  const parent = page ? bookParent(page) : undefined;
  return <>
    <div className="in book-legacy" data-book-layout={page?.layout}>
      <BookNoticeRow />
      <div className="top">
        <Link className="home" to="/toc">‹ {t("回到目录")}</Link>
        {parent ? <Link className="home" to={parent.to}>‹ {t(parent.label)}</Link> : null}
      </div>
      <div className="book-legacy-body">{children}</div>
    </div>
    {page ? <BookFooter page={page.id} /> : null}
  </>;
}
