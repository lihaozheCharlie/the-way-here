import { useSyncExternalStore } from "react";

let length = 0;
const listeners = new Set<() => void>();

/** 「此刻」的输入框里写了多少字。小柴住在页面外面，靠它知道这一段写完了没有。 */
export function publishDraftLength(value: number) {
  if (value === length) return;
  length = value;
  for (const listener of listeners) listener();
}

export function useDraftLength() {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => length, () => 0);
}
