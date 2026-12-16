import { useSyncExternalStore } from "react";
import type { BookTabId } from "../../shared/book/registry";

export type CompanionBubble = {
  /** 一页一次、一次任务一次，认的都是它。 */
  key: string;
  text: string;
  action?: { id: "organize" | "read" | "back" | "ask"; label: string };
  /** 停留多久自己收起；鼠标放上去的时候不数。 */
  linger?: number;
  /** 任务有了结果这类话不等冷却，也不看这一页关没关过。 */
  eager?: boolean;
};

type Translate = (key: string) => string;

/**
 * 这一页小柴想说的话。只说真的、做得到的事：没写就是没写，没有对应的任务就不提。
 * `news` 是整理日记有了结果这类刚发生的事，压过页面自己的那句话。
 */
export function companionTip({ page, tab, draftLength, organizing, news, t }: {
  /** 封面是 cover，其余是页面 id。 */
  page: string;
  tab: BookTabId | undefined;
  draftLength: number;
  organizing: boolean;
  news?: CompanionBubble;
  t: Translate;
}): CompanionBubble | undefined {
  if (news) return news;
  if (page === "cover") return { key: "cover", text: agentAvailable ? t("翻开笔记，或者先跟我说说话。") : t("翻开笔记。") };
  // 这两页自己就在讲这件事，不多说。
  if (page === "organize" || page === "talk") return undefined;
  if (page === "now") {
    return draftLength >= 12 && !organizing
      ? { key: "now-draft", text: t("写完了？我可以帮你把这段整理成今天的日记。"), action: { id: "organize", label: t("整理成日记") } }
      : { key: "now", text: t("不知道写什么？说给我听也行。") };
  }
  if (page === "talks") return { key: page, text: t("有想聊的问题吗？我陪你从原话里往下想。"), action: { id: "ask", label: t("开始聊") } };
  if (tab === "know") return { key: page, text: t("觉得哪一页不太准？直接问我。"), action: { id: "ask", label: t("问问这一页") } };
  if (tab === "dream") return { key: page, text: t("想聊聊这个梦？告诉我从哪一刻开始。"), action: { id: "ask", label: t("聊聊这个梦") } };
  return { key: page, text: t("有什么想记的，或者想弄明白的，找我。") };
}

const LINGER = 9000;
const GAP = 120000;
const shown = new Set<string>();
/** 已经收起的话：任务的结果提示收起之后，页面自己的那句话才有机会说。 */
const retired = new Set<string>();
const listeners = new Set<() => void>();
let lastShownAt = Number.NEGATIVE_INFINITY;
/** 这一句说出口之前，上一句是什么时候说的。 */
let saidBefore = lastShownAt;
let pending: CompanionBubble | undefined;
let current: CompanionBubble | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let hovered = false;
let opening = true;
/** 没连上 AI，小柴就不约人说话。主窗口一拿到库的信息就告诉我。 */
let agentAvailable = true;

function publish(next: CompanionBubble | undefined) {
  if (current === next) return;
  current = next;
  for (const listener of listeners) listener();
}

function arm(ms: number) {
  clearTimeout(timer);
  timer = setTimeout(() => { if (hovered) arm(3000); else withdrawBubble(); }, ms);
}

export function offerBubble(bubble: CompanionBubble | undefined, blocked: boolean) {
  if (bubble && !blocked && pending?.key === bubble.key) return;
  withdrawBubble();
  if (!bubble || blocked || shown.has(bubble.key) || (!bubble.eager && Date.now() - lastShownAt < GAP)) return;
  pending = bubble;
  // 刚打开的时候书还在翻开，等它停稳再出声。
  const wait = opening ? 1200 : 0;
  opening = false;
  // 说出口了才算说过：那时才记一页一次，也从那一刻起隔两分钟再说下一句。
  timer = setTimeout(() => {
    saidBefore = lastShownAt;
    shown.add(bubble.key);
    lastShownAt = Date.now();
    publish(bubble);
    arm(bubble.linger ?? LINGER);
  }, wait);
}

/** 弹层（模型引导、偏好设置、命令面板）盖上来时先收起。这句没人接，不算说过，弹层走了再说一遍。 */
export function hideBubble() {
  if (!pending && !current) return;
  clearTimeout(timer);
  if (current) { shown.delete(current.key); lastShownAt = saidBefore; }
  pending = undefined;
  publish(undefined);
}

export function withdrawBubble() {
  clearTimeout(timer);
  if (pending) retired.add(pending.key);
  if (current) retired.add(current.key);
  pending = undefined;
  publish(undefined);
}

export const bubbleRetired = (key: string) => retired.has(key);
export const readBubble = () => current;
export const setBubbleHovered = (value: boolean) => { hovered = value; };
export const setCompanionAgentAvailable = (value: boolean) => { agentAvailable = value; };

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useCompanionBubble(): CompanionBubble | undefined {
  return useSyncExternalStore(subscribe, () => current, () => undefined);
}

const modalLayer = () => Boolean(document.querySelector('[aria-modal="true"], .sbd.show, .command-palette-layer'));
function watchLayers(notify: () => void) {
  const observer = new MutationObserver(notify);
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-modal", "class"] });
  return () => observer.disconnect();
}
/** 页面上有没有开着的弹层。弹层在等人回答，小柴这时不出声。 */
export const useModalLayer = (): boolean => useSyncExternalStore(watchLayers, modalLayer, () => false);
