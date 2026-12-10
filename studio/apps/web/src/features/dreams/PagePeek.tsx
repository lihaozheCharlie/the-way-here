import { Link } from "react-router-dom";
import type { WikiPage } from "@the-way-here/shared";
import { BookOverlay } from "../../shared/book/BookOverlay";
import { PagerMore } from "../../shared/book/BookPage";
import { useColumnPager } from "../../shared/book/paging";
import { MarkdownBody, documentHeadingPrefix, markdownWithoutSourceRelations } from "../../shared/markdown";
import { apiPageHref, pageHref, type ReturnContext } from "../../shared/routing";
import { useApi } from "../../shared/use-api";
import { useDemoLabels, useI18n } from "../../shared/i18n";

/** 在页内浮层里读一条依据的原始页面：正文照原样渲染，底部留打开完整页面的入口。 */
export function PagePeek({ pageId, returnTo, onClose }: { pageId: string; returnTo?: ReturnContext; onClose: () => void }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const { data: page, loading, error } = useApi<WikiPage>(apiPageHref(pageId));
  const [bodyRoot, bodyCols, pager] = useColumnPager(pageId);
  const title = page ? demo.title(page.title) : t("原始依据");
  // 服务端已把 wiki 链接渲染成页面链接；关联清单不在浮层里复读。
  const rendered = page ? demo.englishDocument(page.relativePath, page.renderedMarkdown, page.outgoingLinks) ?? page.renderedMarkdown : "";
  const body = page ? markdownWithoutSourceRelations(rendered) : "";
  return <BookOverlay className="peek" title={title} onClose={onClose}
    footer={page ? <>
      <span className="pencil-note">{t("原文在这里，梦境的推演引用了它。")}</span>
      <Link className="btn" to={pageHref(pageId)} state={returnTo}>{t("打开完整页面")}</Link>
    </> : undefined}>
    {error ? <p className="book-note" role="alert">{t(error)}</p> : loading || !page ? <p className="book-note" role="status">{t("正在打开原始依据…")}</p> :
      <>
        <div className="pgs ovp" ref={bodyRoot} aria-label={title}><div className="cols" ref={bodyCols}>
          <MarkdownBody headingPrefix={documentHeadingPrefix(page.id)}>{body}</MarkdownBody>
        </div></div>
        <PagerMore pager={pager} className="ovp" />
      </>}
  </BookOverlay>;
}
