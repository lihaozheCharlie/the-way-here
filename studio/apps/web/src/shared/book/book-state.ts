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
 * 哪些开合要记下来：只记读者自己的动作。挂上去那一刻是合是开不算，头一回落在封皮上不是他合上的，
 * 这时直接进到某一页（地址栏、别的窗口带过来）该看到翻开的书。之后他翻开、合上，每变一次给出要记的那一个。
 */
export function bookStateWriter(firstClosed: boolean): (closed: boolean) => BookState | undefined {
  let last = firstClosed;
  return (closed) => {
    if (closed === last) return undefined;
    last = closed;
    return closed ? "closed" : "open";
  };
}

/**
 * 开页时书合不合着。他自己合上或翻开过，就照上次的样子；没动过时只有落在封皮上才合着，
 * 直接进到某一页（从搜索、别的窗口过来）算翻开。
 */
export function bookStartsClosed(pathname: string, state: BookState | ""): boolean {
  if (state === "open") return false;
  if (state === "closed") return true;
  return pathname === "/";
}
