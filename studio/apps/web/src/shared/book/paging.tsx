import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export type ColumnPager = {
  page: number;
  count: number;
  setPage: (page: number) => void;
};

/** 分栏容器（.pgs）和分栏本身（.cols）的两处引用，挂在元素上即可。 */
export type ColumnRefs = [React.RefObject<HTMLDivElement | null>, React.RefObject<HTMLDivElement | null>];

const single = { page: 0, count: 1 };

/** 元素在屏幕上被放大或缩小了多少倍（书页是缩放过的），量不出来时是 0。 */
export function stageScale(element: HTMLElement): number {
  return element.offsetWidth ? element.getBoundingClientRect().width / element.offsetWidth : 0;
}

/**
 * 屏幕上的一个横坐标落在分栏容器的第几栏，量不出来时是 -1。
 * getBoundingClientRect 量的是屏幕上的像素，scrollLeft 和 clientWidth 是元素自己的像素，先折算到同一种。
 */
export function columnAt(cols: HTMLElement, left: number): number {
  const scale = stageScale(cols);
  return cols.clientWidth && scale ? Math.floor(((left - cols.getBoundingClientRect().left) / scale + cols.scrollLeft + 0.5) / cols.clientWidth) : -1;
}

/** 新打开的分栏从哪一头看起。往回翻到上一篇时落在它的最后一栏，这个要求放在路由状态里带过去。 */
export type PagerStart = "start" | "end";
export const pagerFromEnd = { pager: "end" } as const;
export const pagerStart = (state: unknown): PagerStart => ((state as { pager?: unknown } | null)?.pager === "end" ? "end" : "start");

export function useColumnPager(resetKey?: unknown, start: PagerStart = "start"): [...ColumnRefs, ColumnPager] {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const colsRef = useRef<HTMLDivElement | null>(null);
  const wanted = useRef(0);
  const [state, setState] = useState(single);

  const settle = useCallback(() => {
    const element = colsRef.current;
    if (!element) { if (Number.isFinite(wanted.current)) wanted.current = 0; setState(single); return; }
    const width = element.clientWidth;
    if (!width) return;
    element.style.columnWidth = `${width}px`;
    const count = Math.max(1, Math.round(element.scrollWidth / width));
    const page = Math.max(0, Math.min(wanted.current, count - 1));
    // 要求落在最后一栏时先留着它：内容到齐之前量不出最后一栏，到了再落。
    if (Number.isFinite(wanted.current)) wanted.current = page;
    element.scrollLeft = page * width;
    if (rootRef.current) rootRef.current.dataset.n = String(count);
    setState((current) => current.page === page && current.count === count ? current : { page, count });
  }, []);

  useLayoutEffect(() => { wanted.current = start === "end" ? Number.POSITIVE_INFINITY : 0; }, [resetKey, start]);
  // 每次渲染后都量一遍：分栏可能这时才挂上（数据到了才出现），内容也会增减。
  useLayoutEffect(() => { settle(); });
  const setPage = useCallback((page: number) => {
    const element = colsRef.current;
    const count = Number(rootRef.current?.dataset.n) || 1;
    const next = Math.max(0, Math.min(page, count - 1));
    wanted.current = next;
    if (element) element.scrollLeft = next * element.clientWidth;
    setState((current) => ({ ...current, page: next }));
  }, []);

  useEffect(() => {
    const element = colsRef.current;
    if (!element) return;
    // 键盘走进哪一栏就翻到哪一栏：浏览器为了露出焦点会自己把容器滚过去，页脚和页码要跟上是第几栏。
    let pressed: Element | null = null;
    let held = -1;
    const press = (event: PointerEvent) => { pressed = event.target instanceof Element ? event.target : null; held = -1; };
    const follow = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const box = target.getBoundingClientRect();
      const width = element.clientWidth;
      const scale = stageScale(element);
      if (!width || !scale || !box.width) return;
      const column = columnAt(element, box.left);
      // 比一栏还宽的东西（编辑区、整段文字）跨在几栏上，不拿它判断；别的按左边缘算在第几栏，栏里靠右的小按钮不会被算到下一栏。
      if (box.width > width * scale) return;
      if (column < 0 || column === wanted.current) return;
      held = -1;
      // 鼠标按下去才拿到焦点的，等这一下点完再翻：按着的时候挪动内容，松开时点到的就是别的东西了。
      if (pressed && target.contains(pressed)) held = column;
      else setPage(column);
    };
    const settleClick = () => { const column = held; held = -1; pressed = null; if (column >= 0) setPage(column); };
    element.addEventListener("pointerdown", press, true);
    element.addEventListener("focusin", follow);
    element.addEventListener("click", settleClick);
    // 窗口缩放、字体加载完、图片到位，都会改变分栏。
    const resize = new ResizeObserver(settle);
    resize.observe(element);
    const mutate = new MutationObserver(settle);
    mutate.observe(element, { childList: true, subtree: true, characterData: true });
    element.addEventListener("load", settle, true);
    let live = true;
    document.fonts?.ready.then(() => { if (live) settle(); });
    return () => {
      live = false;
      element.removeEventListener("pointerdown", press, true);
      element.removeEventListener("focusin", follow);
      element.removeEventListener("click", settleClick);
      resize.disconnect();
      mutate.disconnect();
      element.removeEventListener("load", settle, true);
    };
  });

  return [rootRef, colsRef, { page: state.page, count: state.count, setPage }];
}
