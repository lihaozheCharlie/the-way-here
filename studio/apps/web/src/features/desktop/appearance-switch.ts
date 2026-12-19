import { useEffect, type KeyboardEvent } from "react";
import { writeAppearance, useAppearance, type Appearance } from "../../shared/appearance";
import { settingsTabSearch, type SettingsTab } from "./settings-tabs";

/** 两种外观的叫法用用户自己的说法；数组顺序就是卡片的顺序。两种外壳共用。 */
export const appearanceChoices: readonly { value: Appearance; name: string }[] = [
  { value: "default", name: "默认" },
  { value: "book", name: "旅人手记" },
];
export const appearanceDescriptions: Record<Appearance, string> = {
  default: "蓝白两色的桌面，栏目在左、内容居中、AI 对话在右。",
  book: "摊开在木桌上的一本手记，一页一页翻着读。",
};

/** 方向键在卡片之间走。radiogroup 的做法是走到哪一张就选中哪一张；不是方向键就返回 undefined。 */
export function appearanceChoiceAt(key: string, current: Appearance): Appearance | undefined {
  const at = appearanceChoices.findIndex((item) => item.value === current);
  const count = appearanceChoices.length;
  const next = key === "ArrowRight" || key === "ArrowDown" ? (at + 1) % count
    : key === "ArrowLeft" || key === "ArrowUp" ? (at - 1 + count) % count
    : key === "Home" ? 0 : key === "End" ? count - 1 : -1;
  return next < 0 ? undefined : appearanceChoices[next]!.value;
}

export type AppearanceSwitch = {
  /** 换之前先做：比如浏览器里先把这个窗口的地址换到偏好设置那一页。 */
  before?: () => void;
  /** 存下偏好之后紧接着做：比如桌面端打开设置窗口，那时偏好已经是新的，新窗口一启动读到的就是新外观。 */
  after?: () => void;
  /** 换完由这个窗口把焦点接回选中的卡片。接手的是别的窗口时写 false。 */
  restoreFocus?: boolean;
};

let focusChosen = false;

/**
 * 选了另一张卡片：存下偏好，把 <html data-appearance> 换掉，通知所有打开的窗口。当前窗口当场换成另一种外壳，
 * 点的那张卡片随旧外壳一起没了，所以新外壳的「外观」页签挂上以后由 focusChosenAppearance() 把焦点接回去。
 */
export function switchAppearance(next: Appearance, around: AppearanceSwitch = {}): void {
  focusChosen = around.restoreFocus !== false;
  around.before?.();
  writeAppearance(next);
  around.after?.();
}

/** 两种外壳的「外观」页签共用的一份状态和键盘操作；卡片长什么样各画各的。 */
export function useAppearanceChooser(around: AppearanceSwitch = {}) {
  const [appearance] = useAppearance();
  useEffect(focusChosenAppearance);
  function choose(next: Appearance) {
    if (next !== appearance) switchAppearance(next, around);
  }
  function move(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const next = appearanceChoiceAt(event.key, appearance);
    if (!next) return;
    event.preventDefault();
    choose(next);
  }
  return { appearance, choose, move };
}

export function focusChosenAppearance(): void {
  if (!focusChosen) return;
  focusChosen = false;
  // 手记的活页纸挂上时会把焦点先放到合上的叉上（外壳的这个动作比子组件晚），所以等这一轮操作落定，再把焦点接到选中的卡片上。
  window.setTimeout(() => { document.querySelector<HTMLElement>('[data-appearance-choices] [role="radio"][aria-checked="true"]')?.focus(); }, 0);
}

/**
 * 留在 /preferences 那条历史上的记号：换成手记外观时要回到哪一页。两种外壳都会留下它——
 * 默认外观在浏览器里打开偏好设置时记下原来那一页；手记主窗口里盖在书上的活页纸要换到默认外观时，
 * 先把这个窗口的地址换到偏好设置，记下的也是原来那一页。跟着这条历史走，在这条历史上换页签、重载都还在。
 */
export interface BookReturn { to: string }
const standAlone = ["/capture", "/preferences", "/privacy", "/conversation"];
const isContentRoute = (to: string) => /^\/(?!\/)/.test(to) && !standAlone.some((route) => to === route || to.startsWith(`${route}?`) || to.startsWith(`${route}/`));

export function bookReturn(state: unknown): BookReturn | undefined {
  const to = (state as { bookReturn?: { to?: unknown } } | null)?.bookReturn?.to;
  return typeof to === "string" && isContentRoute(to) ? { to } : undefined;
}
/** 要写进历史的那个记号。原来那一页本来就是单独的小窗口页面（随手记、偏好设置这些）时不留记号。 */
export function bookReturnState(to: string): { bookReturn: BookReturn } | undefined {
  return isContentRoute(to) ? { bookReturn: { to } } : undefined;
}
/** 换到另一种外观之后要停在偏好设置的「外观」页签上。 */
export const appearanceSettingsRoute = `/preferences${settingsTabSearch("appearance" as SettingsTab)}`;
