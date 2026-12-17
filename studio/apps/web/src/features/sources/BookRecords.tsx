import { useMemo, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { photoAssetUrl, type PhotoMemory, type SourceImportBatch, type WikiPage, type WikiPageSummary } from "@the-way-here/shared";
import { BookPage, PagerMore } from "../../shared/book/BookPage";
import { pagerFromEnd, pagerStart, useColumnPager } from "../../shared/book/paging";
import { useBookTurn } from "../../shared/book/turn";
import { documentHeadingPrefix, MarkdownBody, markdownWithoutSourceRelations, editableMarkdownDocument } from "../../shared/markdown";
import { apiPageHref, pageHref, type ReturnContext } from "../../shared/routing";
import { useApi } from "../../shared/use-api";
import { useDemoLabels, useI18n } from "../../shared/i18n";
import { PageAgentContext } from "../desktop/InspectorContext";
import { bookRecords, readingExcerpt, recordDateLabel, recordKindFrom, recordKindNames, recordKinds, recordThreads, recordTitle, type BookRecord, type RecordKind } from "./book-records";

const threadsPerPage = 4;

function pageIdFromPath(pathname: string): string {
  return pathname.slice("/page/".length).split("/").map((segment) => {
    try { return decodeURIComponent(segment); }
    catch { return segment; }
  }).join("/");
}

export function recordLink(id: string, kind: RecordKind): string {
  return `${pageHref(id)}?${new URLSearchParams({ from: "source", kind })}`;
}

export function BookRecords({ revision }: { revision: number }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const kind = recordKindFrom(params.get("kind"));
  const { data, loading, error } = useApi<WikiPageSummary[]>("/api/pages?sources=true", revision);
  const records = useMemo(() => bookRecords(data), [data]);
  const shown = kind === "all" ? records : records.filter((record) => record.kind === kind);
  const [listRoot, listCols, pager] = useColumnPager(kind);
  // 导入、选中某个文件、继续整理照片记忆，这些仍由文件视图处理。
  if (params.has("import") || params.has("file") || params.has("memory")) return <Navigate replace to={`/sources/files?${params}`} />;
  const count = (item: RecordKind) => item === "all" ? records.length : records.filter((record) => record.kind === item).length;
  return <>
    <BookPage page="logs" title={t("生活记录")} sub={t("日记、照片与账单，都是原始材料")} pager={pager}
      tools={<>
        <Link to="/">{t("+ 记一笔")}</Link>
        <Link to="/sources/files?import=true">{t("导入资料")}</Link>
        <Link to="/sources/files" data-to="/sources/files">{t("整理文件")}</Link>
      </>}>
      <div className="wr">
        <div className="fold" role="group" aria-label={t("按类型筛选")}>
          {(["all", ...recordKinds] as RecordKind[]).filter((item) => item === "all" || item === kind || !records.length || count(item) > 0).map((item) => <button key={item} type="button" className={item === kind ? "on" : ""} aria-pressed={item === kind} onClick={() => setParams(item === "all" ? {} : { kind: item })}>{t(item === "all" ? "全部" : recordKindNames[item])}<small>{records.length ? count(item) : ""}</small></button>)}
        </div>
        <div className="pgs lsl" ref={listRoot}><div className="cols" ref={listCols}>
          <div className="idx" data-catalog>
            {error ? <p className="book-note" role="alert">{t("生活记录暂时无法读取，请刷新重试。")}</p> : null}
            {!error && !loading && !shown.length ? <p className="book-note">{t("还没有记录。写下第一条之后，这里会长出东西。")}</p> : null}
            {shown.map((record) => {
              return <button key={record.page.id} type="button" data-entry data-record={record.page.id} data-to={recordLink(record.page.id, kind)} onClick={() => navigate(recordLink(record.page.id, kind))}>
                <time dateTime={record.date.toISOString()}>{recordDateLabel(record.date)}</time>
                <span className="t">{recordTitle(demo.title(record.page.title))}</span>
                <span className="ld" aria-hidden="true" />
                <span className="k">{t(recordKindNames[record.kind])}</span>
              </button>;
            })}
          </div>
        </div></div>
      </div>
    </BookPage>
    <PageAgentContext context={{ scope: t("生活记录"), title: t("一起翻翻这些记录"), summary: t("日记、照片与账单都是原始材料，可以随时回到原文件核对。"), defaultMode: "read", suggestions: [] }} />
  </>;
}

export function BookRecordPage({ revision, knowledgeBaseId }: { revision: number; knowledgeBaseId: string }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const location = useLocation();
  const navigate = useNavigate();
  const turn = useBookTurn();
  const id = pageIdFromPath(location.pathname);
  const kind = recordKindFrom(new URLSearchParams(location.search).get("kind"));
  const { data: list } = useApi<WikiPageSummary[]>(id ? "/api/pages?sources=true" : "", revision);
  const { data: page, loading, error } = useApi<WikiPage>(id ? apiPageHref(id) : "", revision);
  const { data: batches } = useApi<SourceImportBatch[]>(id ? "/api/imports" : "", revision);
  const siblings = useMemo(() => bookRecords(list).filter((record) => kind === "all" || record.kind === kind), [list, kind]);
  const at = siblings.findIndex((record) => record.page.id === id);
  const record: BookRecord | undefined = siblings[at];
  const [bodyRoot, bodyCols, pager] = useColumnPager(id, pagerStart(location.state));
  const [threadSheet, setThreadSheet] = useState({ id, page: 0 });

  function go(direction: 1 | -1) {
    const target = siblings[at + direction];
    if (!target) return;
    const to = recordLink(target.page.id, kind);
    // 往回翻到上一篇时落在它的最后一栏，接着往回翻。
    const state = direction < 0 ? pagerFromEnd : undefined;
    if (turn) turn(direction > 0 ? "forward" : "backward", () => navigate(to, { state }));
    else navigate(to, { state });
  }

  if (!loading && !page) return <BookPage page="log" tools={<span>{t(recordKindNames[record?.kind ?? "notes"])}</span>}>
    <div className="wr"><p className="book-note">{error ? t(error) : t("页面不存在")}</p></div>
  </BookPage>;
  if (!page) return <BookPage page="log"><div className="wr"><p className="book-note" role="status">{t("正在打开这篇记录…")}</p></div></BookPage>;

  const kindName = recordKindNames[record?.kind ?? "notes"];
  const title = recordTitle(demo.title(page.title));
  const source = demo.englishDocument(page.relativePath, page.markdown, page.outgoingLinks) ?? page.markdown;
  const body = markdownWithoutSourceRelations(editableMarkdownDocument(source, true).body);
  const excerpt = readingExcerpt(body);
  const threads = recordThreads(page);
  const threadPage = threadSheet.id === id ? threadSheet.page : 0;
  const shownThreads = threads.slice(threadPage * threadsPerPage, threadPage * threadsPerPage + threadsPerPage);
  const threadPages = Math.ceil(threads.length / threadsPerPage);
  const returnContext: ReturnContext = { returnTo: `${location.pathname}${location.search}`, returnLabel: t("返回这篇记录") };
  const batch = batches?.find((item) => item.files.some((file) => page.relativePath.endsWith(file.storedPath)));
  const memoryId = batch?.channel === "photos" ? batch.id : undefined;
  const journey = batch?.channel === "alipay" ? batch.journey : undefined;
  const expand = () => navigate(`${pageHref(page.id)}?from=source&read=1`, { state: returnContext });
  const manage = () => navigate(`/sources/files?${new URLSearchParams({ file: page.id })}`);

  return <>
    <BookPage page="log" pager={pager}
      back={{ label: t("生活记录"), to: kind === "all" ? "/sources" : `/sources?kind=${kind}` }}
      neighbors={{ previous: at > 0 ? () => go(-1) : undefined, next: at >= 0 && at < siblings.length - 1 ? () => go(1) : undefined }}
      tools={<>
        <span>{t(kindName)}</span>
        <button type="button" disabled={at <= 0} onClick={() => go(-1)}>‹ {t("前一篇")}</button>
        <span>{at >= 0 ? `${at + 1} / ${siblings.length}` : ""}</span>
        <button type="button" disabled={at < 0 || at >= siblings.length - 1} onClick={() => go(1)}>{t("后一篇")} ›</button>
        <button type="button" onClick={expand}>{t("展开全文")} ›</button>
        {record?.kind === "photos" || record?.kind === "bill" ? <button type="button" onClick={manage}>{t(record.kind === "photos" ? "打开照片记忆" : "打开账单记忆")}</button> : null}
      </>}>
      <div className="wr">
        <div className="en-d">{t("${date}　·　${kind}", { date: recordDateLabel(record?.date ?? new Date(page.start || page.modifiedAt)), kind: t(kindName) })}</div>
        <h1 className="en-t">{title}</h1>
        <div className="pgs lg" ref={bodyRoot}><div className="cols dia" ref={bodyCols}>
          {memoryId && record?.kind === "photos" ? <RecordPhoto memoryId={memoryId} knowledgeBaseId={knowledgeBaseId} revision={revision} title={title} /> : null}
          {journey && record?.kind === "bill" ? <div className="rcpt">{t("${count} 笔交易", { count: journey.transactionCount })}<br />{t("${count} 个活跃日期", { count: journey.activeDays })}<br />{journey.period.start} — {journey.period.end}</div> : null}
          <MarkdownBody headingPrefix={documentHeadingPrefix(page.id)}>{excerpt.text}</MarkdownBody>
          {excerpt.omitted > 0 ? <p className="book-note">{t("后面还有 ${count} 段。", { count: excerpt.omitted })}<button type="button" className="lk" onClick={expand}>{t("展开全文")} ›</button></p> : null}
        </div></div>
        <PagerMore pager={pager} className="lg" />
        <aside className="marg" aria-label={t("牵出的线索")}>
          <div className="pencil-note">{t("牵出的线索")}</div>
          {shownThreads.map((item) => <Link key={item.id} className="chip" to={pageHref(item.id)} state={returnContext}>{demo.title(item.title)}</Link>)}
          {threads.length ? null : <p className="book-note">{t("还没有牵出别的线索。")}</p>}
          {threadPages > 1 ? <div className="mpg">
            <button type="button" aria-label={t("上一组线索")} disabled={threadPage === 0} onClick={() => setThreadSheet({ id, page: threadPage - 1 })}>‹</button>
            <span>{threadPage + 1} / {threadPages}</span>
            <button type="button" aria-label={t("下一组线索")} disabled={threadPage >= threadPages - 1} onClick={() => setThreadSheet({ id, page: threadPage + 1 })}>›</button>
          </div> : null}
        </aside>
      </div>
    </BookPage>
    <PageAgentContext context={{ scope: t("生活记录"), title, pageId: page.id, summary: page.excerpt, defaultMode: "read", suggestions: [t("这份记录让我想到了什么？"), t("它和我之前的哪段经历有关？")] }} />
  </>;
}

function RecordPhoto({ memoryId, knowledgeBaseId, revision, title }: { memoryId: string; knowledgeBaseId: string; revision: number; title: string }) {
  const { data } = useApi<PhotoMemory>(`/api/photo-memories/${encodeURIComponent(memoryId)}?knowledgeBaseId=${encodeURIComponent(knowledgeBaseId)}`, revision);
  const photo = data?.photos[0];
  if (!photo) return null;
  return <figure className="pol"><span className="tape" aria-hidden="true" style={{ left: 56, top: -12, transform: "rotate(-3deg)" }} /><img src={photoAssetUrl(knowledgeBaseId, memoryId, photo.id)} alt={title} /></figure>;
}
