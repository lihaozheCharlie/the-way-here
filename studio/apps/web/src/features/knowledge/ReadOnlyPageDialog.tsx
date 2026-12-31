import { tr, useDemoLabels, useI18n } from "../../shared/i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import type { WikiPage } from "@the-way-here/shared";
import { useApi } from "../../shared/use-api";
import { apiPageHref, pageDestination, pageHref, useReturnContext } from "../../shared/routing";
import { isPlainPrimaryClick, PagePreviewContextProvider } from "../../shared/page-preview";
import { graphCategoryNames } from "../../shared/categories";
import { ReadOnlyDocument } from "../../shared/markdown";
import { Empty, Icon, Loading } from "../../shared/ui";
import { useDismissLayer } from "../../shared/use-dismiss-layer";
import "./read-only-page-dialog.css";

type StackEntry = { id: string; title?: string };

export function ReadOnlyPageDialog({ pageId, revision, onClose, inline = false, relatedPageIds }: { pageId: string; revision: number; onClose: () => void; inline?: boolean; relatedPageIds?: string[] }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const navigate = useNavigate();
  const returnContext = useReturnContext();
  const [stack, setStack] = useState<StackEntry[]>(() => [{ id: pageId }]);
  const rootRef = useRef(pageId);
  if (rootRef.current !== pageId) {
    rootRef.current = pageId;
    setStack([{ id: pageId }]);
  }
  const currentId = stack[stack.length - 1]!.id;
  const previous = stack.length > 1 ? stack[stack.length - 2]! : undefined;
  const dialog = useRef<HTMLDialogElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  useDismissLayer(true, onClose, { priority: 2, element: dialog, outside: true });
  const { data, loading, error } = useApi<WikiPage>(apiPageHref(currentId), revision);

  useEffect(() => {
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.current?.open) dialog.current?.show();
    dialog.current?.focus({ preventScroll: true });
    return () => {
      const target = returnFocus.current;
      if (target?.isConnected) target.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (!data) return;
    setStack((items) => {
      if (items.every((item) => item.id !== data.id || item.title)) return items;
      return items.map((item) => item.id === data.id && !item.title ? { ...item, title: data.title } : item);
    });
  }, [data]);

  const push = useCallback((id: string) => {
    setStack((items) => [...items, { id }]);
    dialog.current?.focus({ preventScroll: true });
  }, []);
  const pop = useCallback(() => {
    setStack((items) => items.length > 1 ? items.slice(0, -1) : items);
    dialog.current?.focus({ preventScroll: true });
  }, []);
  const replaceCurrent = (id: string) => setStack((items) => [...items.slice(0, -1), { id }]);

  const kindLabel = data ? t(graphCategoryNames[data.category] || (data.isSource ? "生活记录" : data.category)) : "";
  const openFullHref = data ? pageDestination(data) : pageHref(currentId);
  const previousLabel = previous ? (previous.title ? demo.title(previous.title) : "") || tr("上一篇") : "";

  const preview = <dialog ref={dialog} tabIndex={-1} className={inline ? "stage-document-dialog agent-evidence-sheet" : "stage-document-dialog"} aria-label={tr(inline ? "依据" : "文件预览")} onCancel={event => { event.preventDefault(); onClose(); }}>
    <header>
      {previous ? <button type="button" className="page-preview-back" title={tr("上一篇")} onClick={pop}>‹ {previousLabel}</button> : null}
      <span className="page-preview-heading">{tr(inline ? "依据" : "文件预览")}{!inline && kindLabel ? ` · ${kindLabel}` : ""}</span>
      <span className="page-preview-spacer" aria-hidden="true" />
      <a className="page-preview-open-full" href={openFullHref} onClick={(event) => {
        if (!isPlainPrimaryClick(event)) return;
        event.preventDefault();
        onClose();
        navigate(openFullHref, { state: returnContext });
      }}>{t("打开整页")} ↗</a>
      <button type="button" className="page-preview-close" aria-label={tr("关闭文件预览")} onClick={onClose}><Icon name="close" size={18} /></button>
    </header>
    {relatedPageIds && relatedPageIds.length > 1 && <nav className="agent-evidence-sources" aria-label={tr("依据")}>{relatedPageIds.map((id, index) => <button key={id} type="button" aria-pressed={currentId === id} onClick={() => replaceCurrent(id)}>{index + 1}. {id.split("/").at(-1)}</button>)}</nav>}
    <div key={currentId} className="stage-document-scroll">
      {loading ? <Loading label={tr("正在读取文件")} /> : error || !data ? <Empty>{error ? tr(error) : tr("文件暂时无法读取")}</Empty> : <PagePreviewContextProvider value={push}><ReadOnlyDocument key={data.id} id={data.id} page={data} markdown={data.renderedMarkdown} /></PagePreviewContextProvider>}
    </div>
  </dialog>;
  return inline ? <><div className="agent-evidence-scrim" aria-hidden="true" />{preview}</> : createPortal(preview, document.body);
}
