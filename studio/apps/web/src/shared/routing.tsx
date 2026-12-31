import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { WikiPageSummary } from "@the-way-here/shared";

import { subscribeLiveRevision } from "./live-revision";
import { isPlainPrimaryClick, usePagePreviewContext } from "./page-preview";
import { useDemoLabels, tr } from "./i18n";

export type ReturnContext = { returnTo: string; returnLabel: string };

export function useLiveRevision(): number {
  const [revision, setRevision] = useState(0);
  useEffect(() => subscribeLiveRevision(() => setRevision((value) => value + 1)), []);
  return revision;
}

export function pageHref(id: string): string {
  return `/page/${id.split("/").map(encodeURIComponent).join("/")}`;
}

export function apiPageHref(id: string): string {
  return `/api/pages/${id.split("/").map(encodeURIComponent).join("/")}`;
}

export function pageDestination(page: Pick<WikiPageSummary, "id" | "category"> & { isSource?: boolean }): string {
  if (page.category === "letters") return `/letters?${new URLSearchParams({ letter: page.id })}`;
  return `${pageHref(page.id)}${page.isSource ? "?from=source" : ""}`;
}

function readerPageId(pathname: string): string {
  if (!pathname.startsWith("/page/")) return "";
  return pathname.slice("/page/".length).split("/").map((segment) => {
    try { return decodeURIComponent(segment); }
    catch { return segment; }
  }).join("/");
}

export function previewPageIdFromHref(href: string | undefined): string | undefined {
  if (!href || !href.startsWith("/") || href.startsWith("//")) return undefined;
  const url = new URL(href, "http://localhost");
  const decode = (segment: string) => {
    try { return decodeURIComponent(segment); } catch { return segment; }
  };
  if (url.pathname.startsWith("/page/")) {
    const id = url.pathname.slice(6).split("/").filter(Boolean).map(decode).join("/");
    return id || undefined;
  }
  if (url.pathname === "/letters") return url.searchParams.get("letter") || undefined;
  if (url.pathname === "/sources" || url.pathname === "/sources/files") {
    return url.searchParams.get("file") || undefined;
  }
  return undefined;
}

export function useOpenPreviewPage(): (pageId: string, href?: string) => void {
  const preview = usePagePreviewContext();
  const navigate = useNavigate();
  const returnContext = useReturnContext();
  return useCallback((pageId: string, href?: string) => {
    if (preview) preview(pageId);
    else navigate(href || pageHref(pageId), { state: returnContext });
  }, [preview, navigate, returnContext]);
}

export function isSourceSectionPage(pathname: string, search: string, state: ReturnContext | null | undefined): boolean {
  if (!pathname.startsWith("/page/")) return false;
  const pageId = readerPageId(pathname);
  if (pageId === "sources" || pageId.startsWith("sources/")) return true;
  if (pageId === "wiki" || pageId.startsWith("wiki/")) return false;
  if (new URLSearchParams(search).get("from") === "source") return true;
  return Boolean(state?.returnTo.split("?")[0]?.startsWith("/sources"));
}

export function mentalModelHref(heading: string): string {
  return `/mental-models?${new URLSearchParams({ model: heading })}`;
}

export function returnContextFor(pathname: string, search = ""): ReturnContext {
  return { returnTo: `${pathname}${search}`, returnLabel: returnLabelForPath(pathname) };
}

export function useReturnContext(): ReturnContext {
  const location = useLocation();
  return { returnTo: `${location.pathname}${location.search}`, returnLabel: returnLabelForPath(location.pathname) };
}

export function PageAnchor({ pageId, href = pageHref(pageId), className, children }: { pageId: string; href?: string; className?: string; children?: ReactNode }) {
  const openPreview = useOpenPreviewPage();
  return <a data-overflow-tooltip="off" data-preview-link="true" href={href} className={className} onClick={(event) => {
    if (!isPlainPrimaryClick(event)) return;
    event.preventDefault();
    openPreview(pageId, href);
  }}>{children}</a>;
}

export function PageLink({ page, className = "", children }: { page: WikiPageSummary; className?: string; children?: ReactNode }) {
  const demo = useDemoLabels();
  return <PageAnchor pageId={page.id} href={pageDestination(page)} className={className}>{children || demo.title(page.title)}</PageAnchor>;
}

function returnLabelForPath(pathname: string): string {
  if (pathname === "/") return tr("返回此刻");
  if (pathname === "/questions" || pathname.startsWith("/focus/")) return tr("返回值得聊聊");
  if (pathname === "/insights") return tr("返回理解自己");
  if (pathname === "/timeline") return tr("返回人生轨迹");
  if (pathname === "/letters") return tr("返回近况回信");
  if (pathname === "/capture") return tr("返回随手记");
  if (pathname === "/relationships") return tr("返回人与世界");
  if (pathname === "/mental-models") return tr("返回思维模型");
  if (pathname.startsWith("/sources")) return tr("返回生活记录");
  if (pathname === "/knowledge") return tr("返回已有理解");
  if (pathname === "/search") return tr("返回搜索结果");
  if (pathname.startsWith("/cards/personal-lines")) return tr("返回个人主线");
  if (pathname.startsWith("/cards/cycles")) return tr("返回反复循环");
  if (pathname.startsWith("/cards/systems")) return tr("返回现实系统");
  if (pathname === "/dreams/points") return tr("返回入梦点");
  if (pathname.startsWith("/dreams")) return tr("返回梦境");
  if (pathname.startsWith("/page/")) return tr("返回上一篇内容");
  return tr("返回上一页");
}
