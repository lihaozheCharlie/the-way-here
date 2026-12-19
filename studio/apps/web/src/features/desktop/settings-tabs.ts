import { useCallback } from "react";
import { useLocation, useSearchParams } from "react-router-dom";

/** 偏好设置的页签，数组里的顺序就是显示顺序。两种外壳共用这一份。 */
export const settingsTabs = ["general", "appearance", "storage", "ai"] as const;
export type SettingsTab = (typeof settingsTabs)[number];
export const settingsTabLabels: Record<SettingsTab, string> = { general: "通用", appearance: "外观", storage: "存储", ai: "AI 助手" };

/** 地址里 ?tab= 指的是哪一页。没写、写错、写的是不认识的页签，都是「通用」。 */
export function settingsTabFrom(search: string): SettingsTab {
  const tab = new URLSearchParams(search).get("tab");
  return settingsTabs.find((item) => item === tab) ?? "general";
}

/** 某一页写进地址后的样子，接在 /preferences 后面。 */
export function settingsTabSearch(tab: SettingsTab): string {
  return `?tab=${tab}`;
}

/**
 * 页签记在地址上：换页签只替换当前这条历史，不往回退的栈里堆。
 * 外壳拿它把自己那份页签交出去；盖在手记主窗口书上的那张活页纸不在这里，它是外壳自己的状态。
 */
export function useSettingsTab(): readonly [SettingsTab, (next: SettingsTab) => void] {
  const [search, setSearch] = useSearchParams();
  const state = useLocation().state;
  // 换页签只改 ?tab= 这一段。这条历史上带着的其它东西原样留着，比如手记主窗口记下的「换回手记要落在哪一页」。
  const choose = useCallback((next: SettingsTab) => { setSearch({ tab: next }, { replace: true, state }); }, [setSearch, state]);
  return [settingsTabFrom(search.toString()), choose] as const;
}
