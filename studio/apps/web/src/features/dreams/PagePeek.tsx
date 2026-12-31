import { Link } from "react-router-dom";
import { useCallback, useEffect, useRef, useState } from "react";
import type { WikiPage } from "@the-way-here/shared";
import { BookOverlay } from "../../shared/book/BookOverlay";
import { PagerMore } from "../../shared/book/BookPage";
import { useColumnPager } from "../../shared/book/paging";
import { MarkdownBody, documentHeadingPrefix, markdownWithoutSourceRelations } from "../../shared/markdown";
import { apiPageHref, pageHref, type ReturnContext } from "../../shared/routing";
import { PagePreviewContextProvider } from "../../shared/page-preview";
import { useApi } from "../../shared/use-api";
import { useDemoLabels, useI18n } from "../../shared/i18n";

export function PagePeek({ pageId, returnTo, onClose }: { pageId: string; returnTo?: ReturnContext; onClose: () => void }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const [stack, setStack] = useState<string[]>(() => [pageId]);
  const rootProp = useRef(pageId);
  if (rootProp.current !== pageId) {
    rootProp.current = pageId;
    setStack([pageId]);
  }
  const currentId = stack[stack.length - 1] || pageId;
  const { data: page, loading, error } = useApi<WikiPage>(apiPageHref(currentId));
  const [bodyRoot, bodyCols, pager] = useColumnPager(currentId);
  const lastFocusedId = useRef(currentId);
  useEffect(() => {
    if (lastFocusedId.current === currentId) return;
    lastFocusedId.current = currentId;
    bodyRoot.current?.focus({ preventScroll: true });
    const overlay = bodyRoot.current?.closest<HTMLElement>(".ovl");
    if (overlay) overlay.scrollTop = 0;
  }, [currentId, bodyRoot]);
  const push = useCallback((id: string) => setStack((items) => [...items, id]), []);
  const pop = useCallback(() => setStack((items) => items.length > 1 ? items.slice(0, -1) : items), []);
  const title = page ? demo.title(page.title) : t("原始依据");
  // 服务端已把 wiki 链接渲染成页面链接；关联清单不在浮层里复读。
  const rendered = page ? demo.englishDocument(page.relativePath, page.renderedMarkdown, page.outgoingLinks) ?? page.renderedMarkdown : "";
  const body = page ? markdownWithoutSourceRelations(rendered) : "";
  return <BookOverlay className="peek" title={title} onClose={onClose}
    footer={page || stack.length > 1 ? <>
      {stack.length > 1 ? <button type="button" className="lk book-overlay-back" onClick={pop}>‹ {t("上一篇")}</button> : null}
      {page ? <><span className="pencil-note">{t("原文在这里，梦境的推演引用了它。")}</span>
      <Link className="btn" to={pageHref(currentId)} state={returnTo}>{t("打开完整页面")}</Link></> : null}
    </> : undefined}>
    {error ? <p className="book-note" role="alert">{t("这一页暂时读不出来，请刷新重试。")}</p> : loading || !page ? <p className="book-note" role="status">{t("正在打开原始依据…")}</p> :
      <>
        <div className="pgs ovp" ref={bodyRoot} tabIndex={-1} aria-label={title}><div className="cols" ref={bodyCols}>
          <PagePreviewContextProvider value={push}><MarkdownBody headingPrefix={documentHeadingPrefix(page.id)}>{body}</MarkdownBody></PagePreviewContextProvider>
        </div></div>
        <PagerMore pager={pager} className="ovp" />
      </>}
  </BookOverlay>;
}
