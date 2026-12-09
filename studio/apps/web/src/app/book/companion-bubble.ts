import { useSyncExternalStore } from "react";
import type { BookTabId } from "../../shared/book/registry";

/** 小柴想多说的一句话。动作只是一个名字，由摆件按当时所在的页面换成真正要做的事。 */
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
  if (page === "cover") return { key: "cover", text: t("翻开笔记，或者先跟我说说话。") };
  // 这两页自己就在讲这件事，不多说。
  if (page === "organize" || page === "talk") return undefined;
  if (page === "now") {
    // 整理只在真的写了东西、且没有一次正在跑的时候才提。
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
/** 这次会话里哪些话已经说过；换过页面也不重复。只放在内存里。 */
const shown = new Set<string>();
/** 已经收起的话：任务的结果提示收起之后，页面自己的那句话才有机会说。 */
const retired = new Set<string>();
const listeners = new Set<() => void>();
let lastShownAt = Number.NEGATIVE_INFINITY;
let pending: CompanionBubble | undefined;
let current: CompanionBubble | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let hovered = false;
let opening = true;

function publish(next: CompanionBubble | undefined) {
  if (current === next) return;
  current = next;
  for (const listener of listeners) listener();
}

function arm(ms: number) {
  clearTimeout(timer);
  timer = setTimeout(() => { if (hovered) arm(3000); else withdrawBubble(); }, ms);
}

/** 把这一页想说的话交给小柴。被挡住、说过、或者离上一句太近，就不出声。 */
export function offerBubble(bubble: CompanionBubble | undefined, blocked: boolean) {
  // 同一句正在说或者正要说，不要打断它。
  if (bubble && !blocked && pending?.key === bubble.key) return;
  withdrawBubble();
  if (!bubble || blocked || shown.has(bubble.key) || (!bubble.eager && Date.now() - lastShownAt < GAP)) return;
  shown.add(bubble.key);
  lastShownAt = Date.now();
  pending = bubble;
  // 刚打开的时候书还在翻开，等它停稳再出声。
  const wait = opening ? 1200 : 0;
  opening = false;
  timer = setTimeout(() => { publish(bubble); arm(bubble.linger ?? LINGER); }, wait);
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

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useCompanionBubble(): CompanionBubble | undefined {
  return useSyncExternalStore(subscribe, () => current, () => undefined);
}
