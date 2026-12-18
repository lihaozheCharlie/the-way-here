import { useEffect, useState } from "react";
import { readPreference, writePreference } from "./preference-storage";

export type Appearance = "default" | "book";
export const appearancePreferenceKey = "desktop.appearance";

const themeColors: Record<Appearance, string> = { default: "#f3f7fd", book: "#c99d6b" };

/** 存的只有 "book" 才算手记；没存、存坏了都回到默认外观，升级上来的用户不会被打断。读偏好失败也不该挡住启动。 */
export function readAppearance(): Appearance {
  try { return readPreference(appearancePreferenceKey) === "book" ? "book" : "default"; }
  catch { return "default"; }
}

export function applyAppearance(next: Appearance): void {
  document.documentElement.dataset.appearance = next;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", themeColors[next]);
}

/** 渲染之外的地方（翻译、事件处理）问当前外观，看 <html> 上的投影；组件里用 useAppearance()。 */
export function currentAppearance(): Appearance {
  return typeof document !== "undefined" && document.documentElement.dataset.appearance === "book" ? "book" : "default";
}

export function writeAppearance(next: Appearance): void {
  writePreference(appearancePreferenceKey, next);
  applyAppearance(next);
  window.dispatchEvent(new Event("desktop-preference"));
}

/** 状态只有一个主人：存下来的偏好。这里的 state 是它的镜像，`<html data-appearance>` 是它的投影。 */
export function useAppearance(): readonly [Appearance, (next: Appearance) => void] {
  const [appearance, setAppearance] = useState(readAppearance);
  useEffect(() => {
    const refresh = () => setAppearance(readAppearance());
    window.addEventListener("storage", refresh);
    window.addEventListener("desktop-preference", refresh);
    return () => { window.removeEventListener("storage", refresh); window.removeEventListener("desktop-preference", refresh); };
  }, []);
  // 不经 main.tsx 启动的测试和入口也对得上：读到什么，<html> 就投影成什么。
  useEffect(() => { applyAppearance(appearance); }, [appearance]);
  return [appearance, writeAppearance] as const;
}
