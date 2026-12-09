import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export type ColumnPager = {
  /** 放分栏内容的容器（.pgs）；总页数同时写在它的 data-n 上。 */
  rootRef: (element: HTMLDivElement | null) => void;
  /** 分栏本身（.cols）：容器有多宽，一页就有多宽，写不下的流到下一栏。 */
  colsRef: (element: HTMLDivElement | null) => void;
  page: number;
  count: number;
  setPage: (page: number) => void;
};

const single = { page: 0, count: 1 };

/** 一页写不下时像书一样分栏。resetKey 变了（换了筛选或换了一篇）回到第一栏。 */
export function useColumnPager(resetKey?: unknown): ColumnPager {
  const root = useRef<HTMLDivElement | null>(null);
  const cols = useRef<HTMLDivElement | null>(null);
  const wanted = useRef(0);
  // 只用来在分栏元素挂上、换掉之后重新量一次。
  const [mounted, setMounted] = useState<HTMLDivElement | null>(null);
  const [state, setState] = useState(single);

  const colsRef = useCallback((element: HTMLDivElement | null) => { cols.current = element; setMounted(element); }, []);
  const rootRef = useCallback((element: HTMLDivElement | null) => { root.current = element; }, []);

  const settle = useCallback(() => {
    const element = cols.current;
    if (!element) { wanted.current = 0; setState(single); return; }
    const width = element.clientWidth;
    if (!width) return;
    element.style.columnWidth = `${width}px`;
    const count = Math.max(1, Math.round(element.scrollWidth / width));
    const page = Math.max(0, Math.min(wanted.current, count - 1));
    wanted.current = page;
    element.scrollLeft = page * width;
    if (root.current) root.current.dataset.n = String(count);
    setState((current) => current.page === page && current.count === count ? current : { page, count });
  }, []);

  useLayoutEffect(() => { wanted.current = 0; }, [resetKey]);
  useLayoutEffect(() => { settle(); }, [settle, mounted]);
  useEffect(() => {
    const element = cols.current;
    if (!element) return;
    // 内容增减、窗口缩放、字体加载完，都会改变分栏。
    const resize = new ResizeObserver(settle);
    resize.observe(element);
    const mutate = new MutationObserver(settle);
    mutate.observe(element, { childList: true, subtree: true, characterData: true });
    document.fonts?.ready.then(settle);
    return () => { resize.disconnect(); mutate.disconnect(); };
  }, [mounted, settle]);

  const setPage = useCallback((page: number) => {
    const element = cols.current;
    const count = Number(root.current?.dataset.n) || 1;
    const next = Math.max(0, Math.min(page, count - 1));
    wanted.current = next;
    if (element) element.scrollLeft = next * element.clientWidth;
    setState((current) => ({ ...current, page: next }));
  }, []);

  return { rootRef, colsRef, page: state.page, count: state.count, setPage };
}
