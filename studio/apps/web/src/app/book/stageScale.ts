import { useLayoutEffect, useState } from "react";

/** 设计稿的舞台尺寸：书按它排版，再整体缩放到窗口里。 */
export const STAGE_WIDTH = 1240;
export const STAGE_HEIGHT = 800;

function fitScale(): number {
  const width = typeof window.innerWidth === "number" ? window.innerWidth : STAGE_WIDTH;
  const height = typeof window.innerHeight === "number" ? window.innerHeight : STAGE_HEIGHT;
  return Math.min(width / STAGE_WIDTH, height / STAGE_HEIGHT) * 0.98;
}

/**
 * 书按窗口大小缩放。页面加载途中窗口还会变大小：开得比屏幕的可用区域高时，系统会把它压矮，
 * 那一下 resize 事件可能赶在监听挂上之前。所以盯着页面根元素：ResizeObserver 从观察那一刻起不漏，挂上时还会按当前大小报一次。
 */
export function useStageScale() {
  const [scale, setScale] = useState(fitScale);
  useLayoutEffect(() => {
    const fit = () => setScale(fitScale());
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    if (observer) observer.observe(document.documentElement);
    else window.addEventListener("resize", fit);
    return () => { observer?.disconnect(); if (!observer) window.removeEventListener("resize", fit); };
  }, []);
  return scale;
}
