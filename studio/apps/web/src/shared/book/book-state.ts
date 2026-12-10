/** 书是合着还是翻开，记在这次会话里：刷新之后照上次的样子。 */

const bookStateKey = "the-way-here.book-state";

export type BookState = "open" | "closed";

export function readBookState(): BookState | "" {
  try {
    const state = sessionStorage.getItem(bookStateKey);
    return state === "open" || state === "closed" ? state : "";
  } catch { return ""; }
}

export function rememberBookState(state: BookState): void {
  try { sessionStorage.setItem(bookStateKey, state); } catch { /* The book still opens for this session. */ }
}

/**
 * 开页时书合不合着。合上或翻开过，就照上次的样子；第一次来时只有落在封皮上才合着，
 * 直接进到某一页（从搜索、别的窗口过来）算翻开。
 */
export function bookStartsClosed(pathname: string, state: BookState | ""): boolean {
  if (state === "open") return false;
  if (state === "closed") return true;
  return pathname === "/";
}
