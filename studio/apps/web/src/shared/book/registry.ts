/** 「旅人手记」的信息架构：五个页签，以及每个页签下的页面。每一章从一页目录开始，目录里点一条翻到一页纸。 */

export type TurnDirection = "forward" | "backward";

export type BookTabId = "now" | "talks" | "logs" | "know" | "dream";

export type BookTab = { id: BookTabId; label: string; to: string; height: number; color: string };

export const bookTabs: readonly BookTab[] = [
  { id: "now", label: "此刻", to: "/", height: 76, color: "var(--book-tab-now)" },
  { id: "talks", label: "值得聊聊", to: "/questions", height: 118, color: "var(--book-tab-talks)" },
  { id: "logs", label: "生活记录", to: "/sources", height: 118, color: "var(--book-tab-logs)" },
  { id: "know", label: "已有理解", to: "/knowledge", height: 118, color: "var(--book-tab-know)" },
  { id: "dream", label: "梦境", to: "/dreams", height: 76, color: "var(--book-tab-dream)" },
];

export type BookPaper = "lined" | "dot" | "grid" | "cream" | "blank";

/**
 * 一页是怎么用的。书只有两种正文页：catalog 像目录一样列着可以翻过去的条目，sheet 是一页纸、只有一条内容、正文从左边距铺开。
 * write 是动手写或填的一页，tool 是文件整理那种树、列表和预览并排的工作页。
 */
export type BookLayout = "catalog" | "sheet" | "write" | "tool";

export type BookPageId =
  | "toc" | "now" | "organize" | "talks" | "talk" | "logs" | "log" | "files"
  | "know" | "insight" | "icard" | "timeline" | "stage" | "letters" | "letter" | "people" | "read"
  | "dream" | "dpoints" | "ddesc" | "dprep" | "dprog" | "ddetail" | "dins" | "futures" | "future" | "search";

export type BookPageDef = {
  id: BookPageId;
  label: string;
  /** 页脚上的页码。全书只有一份，按翻页的先后递增：向前翻是页码变大，向后翻是变小。 */
  folio: number;
  layout: BookLayout;
  paper: BookPaper;
  tab?: BookTabId;
  up?: BookPageId;
  /** 这一页的固定地址；按内容变化的页面（某一天的记录）没有。 */
  to?: string;
  matches: (pathname: string, search: string) => boolean;
};

type Match = (pathname: string, search: string) => boolean;
const exact = (...paths: string[]) => ((pathname: string) => paths.includes(pathname)) as Match;
const under = (prefix: string) => ((pathname: string) => pathname === prefix || pathname.startsWith(`${prefix}/`)) as Match;
const any = (...matches: Match[]): Match => (pathname, search) => matches.some((match) => match(pathname, search));
/** /dreams/ 下某一个梦自己的地址；入梦点、描述、准备、洞察这几页各有各的地址，不算。 */
const dreamPage = (suffix: RegExp): Match => (pathname) => {
  const rest = pathname.slice("/dreams".length);
  return suffix.test(rest) && !["/points", "/describe", "/prepare", "/insights"].includes(rest);
};
/** 一个章节的两页：不带参数是它的目录，带着某一条的参数就是那一条的纸页。 */
const section = (prefix: string, key: string, hasItem: boolean): Match => (pathname, search) => {
  if (!under(prefix)(pathname, search)) return false;
  return new URLSearchParams(search).has(key) === hasItem;
};
/** 旧地址 /cards/… 和 /mental-models 落在理解自己的目录上，再由路由换到新地址。 */
const insightCatalog: Match = (pathname, search) => section("/insights", "item", false)(pathname, search) || any(under("/cards"), under("/mental-models"))(pathname, search);

// 次序就是翻页的先后，页码顺着排。
export const bookPages: readonly BookPageDef[] = [
  { id: "toc", label: "目录", folio: 1, layout: "catalog", paper: "lined", to: "/toc", matches: exact("/toc") },
  { id: "now", label: "此刻", folio: 2, layout: "write", paper: "lined", tab: "now", to: "/", matches: exact("/") },
  { id: "talks", label: "值得聊聊", folio: 3, layout: "catalog", paper: "dot", tab: "talks", to: "/questions", matches: exact("/questions") },
  { id: "talk", label: "值得聊聊", folio: 4, layout: "sheet", paper: "dot", tab: "talks", up: "talks", matches: under("/focus") },
  { id: "logs", label: "生活记录", folio: 5, layout: "catalog", paper: "lined", tab: "logs", to: "/sources", matches: exact("/sources", "/sources/materials") },
  { id: "log", label: "生活记录", folio: 6, layout: "sheet", paper: "lined", tab: "logs", up: "logs", matches: isRecordPath },
  { id: "know", label: "已有理解", folio: 7, layout: "catalog", paper: "cream", tab: "know", to: "/knowledge", matches: exact("/knowledge") },
  { id: "insight", label: "理解自己", folio: 8, layout: "catalog", paper: "cream", tab: "know", up: "know", to: "/insights", matches: insightCatalog },
  { id: "icard", label: "理解自己", folio: 9, layout: "sheet", paper: "cream", tab: "know", up: "insight", matches: section("/insights", "item", true) },
  { id: "timeline", label: "人生轨迹", folio: 10, layout: "catalog", paper: "grid", tab: "know", up: "know", to: "/timeline", matches: section("/timeline", "stage", false) },
  { id: "stage", label: "人生轨迹", folio: 11, layout: "sheet", paper: "grid", tab: "know", up: "timeline", matches: section("/timeline", "stage", true) },
  { id: "letters", label: "近况回信", folio: 12, layout: "catalog", paper: "cream", tab: "know", up: "know", to: "/letters", matches: section("/letters", "letter", false) },
  { id: "letter", label: "近况回信", folio: 13, layout: "sheet", paper: "cream", tab: "know", up: "letters", matches: section("/letters", "letter", true) },
  // 人与世界只有目录：点一个人直接翻到他的那一页（阅读页带着 from=people 回到这里）。
  { id: "people", label: "人与世界", folio: 14, layout: "catalog", paper: "dot", tab: "know", up: "know", to: "/relationships", matches: under("/relationships") },
  { id: "dream", label: "梦境", folio: 15, layout: "write", paper: "lined", tab: "dream", to: "/dreams", matches: exact("/dreams") },
  { id: "dpoints", label: "入梦点", folio: 16, layout: "catalog", paper: "dot", tab: "dream", up: "dream", to: "/dreams/points", matches: exact("/dreams/points") },
  { id: "ddesc", label: "描述那一刻", folio: 17, layout: "write", paper: "lined", tab: "dream", up: "dpoints", matches: exact("/dreams/describe") },
  { id: "dprep", label: "入梦准备", folio: 18, layout: "write", paper: "lined", tab: "dream", up: "dpoints", matches: exact("/dreams/prepare") },
  { id: "dprog", label: "入梦进度", folio: 19, layout: "sheet", paper: "cream", tab: "dream", up: "dream", matches: dreamPage(/^\/[^/]+\/progress$/) },
  { id: "ddetail", label: "梦境", folio: 20, layout: "sheet", paper: "cream", tab: "dream", up: "dream", matches: dreamPage(/^\/[^/]+(?:\/(?!progress$)[^/]+)?$/) },
  { id: "dins", label: "已收藏的洞察", folio: 21, layout: "catalog", paper: "lined", tab: "dream", up: "dream", to: "/dreams/insights", matches: exact("/dreams/insights") },
  { id: "organize", label: "整理成日记", folio: 22, layout: "write", paper: "lined", tab: "now", up: "now", to: "/organize", matches: under("/organize") },
  // 看见未来有两页：不带参数是「现在的我」和几条路的目录，带着 future 参数是其中一条路。
  { id: "futures", label: "看见未来", folio: 23, layout: "catalog", paper: "grid", tab: "dream", up: "dream", to: "/predict-self", matches: section("/predict-self", "future", false) },
  { id: "future", label: "看见未来", folio: 24, layout: "sheet", paper: "grid", tab: "dream", up: "futures", matches: section("/predict-self", "future", true) },
  { id: "search", label: "搜索", folio: 25, layout: "catalog", paper: "dot", to: "/search", matches: under("/search") },
  { id: "files", label: "生活记录", folio: 26, layout: "tool", paper: "grid", tab: "logs", up: "logs", to: "/sources/files", matches: under("/sources/files") },
  { id: "read", label: "阅读", folio: 27, layout: "sheet", paper: "cream", tab: "know", matches: (pathname, search) => under("/page")(pathname, search) && !isRecordPath(pathname, search) },
];

const parents: Partial<Record<BookPageId, { label: string; to: string }>> = {
  now: { label: "此刻", to: "/" },
  talks: { label: "值得聊聊", to: "/questions" },
  logs: { label: "生活记录", to: "/sources" },
  know: { label: "已有理解", to: "/knowledge" },
  insight: { label: "理解自己", to: "/insights" },
  timeline: { label: "人生轨迹", to: "/timeline" },
  letters: { label: "近况回信", to: "/letters" },
  people: { label: "人与世界", to: "/relationships" },
  dream: { label: "梦境", to: "/dreams" },
  dpoints: { label: "入梦点", to: "/dreams/points" },
};

export function bookPageAt(pathname: string, search = ""): BookPageDef | undefined {
  return bookPages.find((page) => page.matches(pathname, search));
}

export function bookPageById(id: BookPageId): BookPageDef | undefined {
  return bookPages.find((page) => page.id === id);
}

export function bookParent(page: BookPageDef): { label: string; to: string } | undefined {
  return page.up ? parents[page.up] : undefined;
}

export function bookTurnDirection(from: BookPageDef, to: BookPageDef): TurnDirection {
  return to.folio < from.folio ? "backward" : "forward";
}

export function isRecordPath(pathname: string, search = ""): boolean {
  if (!pathname.startsWith("/page/")) return false;
  // 带上 read 是从单篇页「展开全文」去的完整文档，算另一页。
  if (new URLSearchParams(search).has("read")) return false;
  const id = pathname.slice("/page/".length);
  if (id === "sources" || id.startsWith("sources/")) return true;
  return new URLSearchParams(search).get("from") === "source";
}

export function bookTabFor(page: BookPageDef): BookTab | undefined {
  return bookTabs.find((tab) => tab.id === page.tab);
}
