import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import type { WikiPage } from "@the-way-here/shared";
import { graphCategoryNames } from "../../shared/categories";
import { BookPage, PagerMore } from "../../shared/book/BookPage";
import { useColumnPager } from "../../shared/book/paging";
import { useBookTurn } from "../../shared/book/turn";
import { documentHeadingPrefix, editableMarkdownDocument, MarkdownBody } from "../../shared/markdown";
import { apiPageHref, pageHref, useOpenPreviewPage } from "../../shared/routing";
import { useApi } from "../../shared/use-api";
import { FileMenu } from "../../shared/FileMenu";
import { useDemoLabels, useI18n } from "../../shared/i18n";
import { PageAgentContext } from "../desktop/InspectorContext";
import { recordTitle } from "../sources/book-records";
import { usePublishReaderLocation } from "./reader-location";

export function BookReadPage({ revision }: { revision: number }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const navigate = useNavigate();
  const turn = useBookTurn();
  const pageId = useParams()["*"] || "";
  const location = useLocation();
  const { data: page, loading, error } = useApi<WikiPage>(pageId ? apiPageHref(pageId) : "", revision);
  usePublishReaderLocation(page && pageId ? { pageId, isSource: page.isSource, category: page.category } : undefined);
  const [root, cols, pager] = useColumnPager(pageId);
  const openPreview = useOpenPreviewPage();
  // 从人与世界的目录点进来，回去还回那份目录；其余照这一页是原始材料还是整理出来的页面。
  // 从哪一章点开的，纸页上的「‹」就翻回那一章；从一段人生里点开的，翻回那一段。
  const query = new URLSearchParams(location.search);
  const fromPeople = query.get("from") === "people";
  const fromStage = query.get("from") === "stage" ? query.get("stage") : null;
  const back = fromPeople ? { label: t("人与世界"), to: "/relationships" }
    : fromStage ? { label: t("人生轨迹"), to: `/timeline?stage=${encodeURIComponent(fromStage)}` } : { label: t(page?.isSource ? "生活记录" : "已有理解"), to: page?.isSource ? "/sources" : "/knowledge" };
  const category = page ? t(graphCategoryNames[page.category] || (page.isSource ? "生活记录" : page.category)) : "";
  const date = page?.start || page?.end || "";
  // 整理出来的页面里有 [[这样]] 的双链，读服务端转好的版本；英文演示稿另有一份。
  const source = page ? (demo.englishDocument(page.relativePath, page.markdown, page.outgoingLinks) ?? page.renderedMarkdown) : "";
  const body = editableMarkdownDocument(source, true).body;
  // 原始材料的完整地址带着 read，编辑时也要带着，不然又回到单篇记录。
  const here = `${location.pathname}${location.search}`;
  const editHref = page ? (page.isSource ? `${pageHref(page.id)}?from=source&read=1&edit=1` : `${pageHref(page.id)}?edit=1`) : "";
  const letterPage = page?.category === "letters";
  const sources = (page?.sources ?? []).filter((path) => /\.md$/i.test(path)).map((path) => ({ id: path.replace(/\.md$/i, ""), label: recordTitle(path.split("/").at(-1)!.replace(/\.md$/i, "")) }));
  const incoming = page?.incomingLinks ?? [];

  function go(to: string) {
    if (turn) turn("forward", () => navigate(to)); else navigate(to);
  }

  return <>
    <BookPage page="read" title={page ? demo.title(page.title) : t("阅读")} sub={page ? `${category}${date ? `\u3000${date}` : ""}` : undefined} back={back} pager={pager}
      // 整理出来的页面在这里改名、打开原始目录或删除；列表上不再摆文件菜单，这些都归到页面上。
      // 近况回信由 Mac 构建写入，和其他页面的改写走回信自己的修正与版本，这里只读。
      tools={page && !letterPage ? <>
        <Link to={editHref} state={{ returnTo: here, returnLabel: t("回到这一页") }}>{t("编辑这一页")} ›</Link>
        {page.isSource ? null : <FileMenu page={page} onDeleted={() => go(back.to)} />}
      </> : undefined}>
      <div className="wr read-page">
        <div className="pgs ovp" ref={root}><div className="cols rdr" ref={cols}>
          {loading ? <p className="book-note" role="status">{t("正在读取这一页…")}</p> : null}
          {!loading && (error || !page) ? <p className="book-note" role="alert">{error ? t(error) : t("页面不存在")}</p> : null}
          {page ? <>
            <MarkdownBody headingPrefix={documentHeadingPrefix(page.id)}>{body}</MarkdownBody>
            {sources.length || incoming.length ? <div className="rtr">
              <div className="pencil-note">{t("证据与关联")}</div>
              {sources.length ? <div className="rt"><i>{t("来源")}</i><span>{sources.map((item) => <button key={item.id} type="button" className="chip" onClick={() => openPreview(item.id)}>{demo.title(item.label)}</button>)}</span></div> : null}
              {incoming.length ? <div className="rt"><i>{t("被这些页面引用")}</i><span>{incoming.map((item) => <button key={item.id} type="button" className="chip" onClick={() => openPreview(item.id)}>{demo.heading(item.relativePath, item.excerpt) || demo.title(item.title)}</button>)}</span></div> : null}
            </div> : null}
          </> : null}
        </div></div>
        <PagerMore pager={pager} className="ovp" />
      </div>
    </BookPage>
    <PageAgentContext context={{
      scope: `${t(page?.isSource ? "原始材料" : "知识页面")} · ${category}`,
      title: page ? demo.title(page.title) : t("阅读"),
      pageId: page?.id,
      summary: page ? demo.excerpt(page.relativePath, page.excerpt) : "",
      defaultMode: page?.isSource || page?.category === "letters" ? "read" : "write",
      suggestions: [],
    }} />
  </>;
}
