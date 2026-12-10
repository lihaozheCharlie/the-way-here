/** 「旅人手记」的信息架构：五个页签，以及每个页签下的页面。页码与设计稿 PAGES 一致。 */

/** 往后翻是向前（右手边的页翻过来），往前翻是向后。 */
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

/** 纸张类型：横线、点阵、方格、奶油色、空白。 */
export type BookPaper = "lined" | "dot" | "grid" | "cream" | "blank";

export type BookPageId =
  | "toc" | "now" | "organize" | "talks" | "talk" | "logs" | "log" | "files"
  | "know" | "insight" | "timeline" | "letters" | "people" | "read"
  | "dream" | "dpoints" | "ddesc" | "dprep" | "dprog" | "ddetail" | "dins" | "future" | "search";

export type BookPageDef = {
  id: BookPageId;
  /** 页面的名字，用在窗口标题和命令面板里。 */
  label: string;
  /** 页脚上的页码，与设计稿一致。 */
  folio: number;
  paper: BookPaper;
  tab?: BookTabId;
  /** 上一级页面；有上一级时标题旁多一条「‹ 回到某页」。 */
  up?: BookPageId;
  /** 这一页的固定地址；按内容变化的页面（某一天的记录）没有。 */
  to?: string;
  matches: (pathname: string, search: string) => boolean;
};

type Match = (pathname: string, search: string) => boolean;
const exact = (...paths: string[]) => ((pathname: string) => paths.includes(pathname)) as Match;
const under = (prefix: string) => ((pathname: string) => pathname === prefix || pathname.startsWith(`${prefix}/`)) as Match;
const any = (...matches: Match[]): Match => (pathname, search) => matches.some((match) => match(pathname, search));
const dreamPage = (suffix: RegExp) => ((pathname: string) => suffix.test(pathname.slice("/dreams".length))) as Match;

export const bookPages: readonly BookPageDef[] = [
  { id: "toc", label: "目录", folio: 1, paper: "lined", to: "/toc", matches: exact("/toc") },
  { id: "now", label: "此刻", folio: 2, paper: "lined", tab: "now", to: "/", matches: exact("/") },
  { id: "talks", label: "值得聊聊", folio: 3, paper: "dot", tab: "talks", to: "/questions", matches: exact("/questions") },
  { id: "talk", label: "值得聊聊", folio: 4, paper: "dot", tab: "talks", up: "talks", matches: under("/focus") },
  { id: "logs", label: "生活记录", folio: 5, paper: "lined", tab: "logs", to: "/sources", matches: exact("/sources", "/sources/materials") },
  { id: "log", label: "生活记录", folio: 6, paper: "lined", tab: "logs", up: "logs", matches: isRecordPath },
  { id: "files", label: "生活记录", folio: 20, paper: "grid", tab: "logs", up: "logs", to: "/sources/files", matches: under("/sources/files") },
  { id: "know", label: "已有理解", folio: 7, paper: "cream", tab: "know", to: "/knowledge", matches: exact("/knowledge") },
  { id: "insight", label: "理解自己", folio: 8, paper: "cream", tab: "know", up: "know", to: "/insights", matches: any(under("/insights"), under("/cards"), under("/mental-models")) },
  { id: "timeline", label: "人生轨迹", folio: 9, paper: "grid", tab: "know", up: "know", to: "/timeline", matches: under("/timeline") },
  { id: "letters", label: "近况回信", folio: 10, paper: "cream", tab: "know", up: "know", to: "/letters", matches: under("/letters") },
  { id: "people", label: "人与世界", folio: 11, paper: "dot", tab: "know", up: "know", to: "/relationships", matches: under("/relationships") },
  { id: "read", label: "阅读", folio: 21, paper: "cream", tab: "know", matches: under("/page") },
  { id: "dream", label: "梦境", folio: 12, paper: "lined", tab: "dream", to: "/dreams", matches: exact("/dreams") },
  { id: "dpoints", label: "入梦点", folio: 13, paper: "dot", tab: "dream", up: "dream", to: "/dreams/points", matches: exact("/dreams/points") },
  { id: "ddesc", label: "描述那一刻", folio: 14, paper: "lined", tab: "dream", up: "dpoints", matches: exact("/dreams/describe") },
  { id: "dprep", label: "入梦准备", folio: 15, paper: "lined", tab: "dream", up: "dpoints", matches: exact("/dreams/prepare") },
  { id: "dins", label: "已收藏的洞察", folio: 18, paper: "lined", tab: "dream", up: "dream", to: "/dreams/insights", matches: exact("/dreams/insights") },
  { id: "dprog", label: "入梦进度", folio: 16, paper: "cream", tab: "dream", up: "dream", matches: dreamPage(/^\/[^/]+\/progress$/) },
  { id: "ddetail", label: "梦境", folio: 17, paper: "cream", tab: "dream", up: "dream", matches: dreamPage(/^\/[^/]+$/) },
  { id: "organize", label: "整理成日记", folio: 19, paper: "lined", tab: "now", up: "now", to: "/organize", matches: under("/organize") },
  { id: "future", label: "看见未来", folio: 22, paper: "grid", tab: "dream", up: "dream", to: "/predict-self", matches: under("/predict-self") },
  { id: "search", label: "搜索", folio: 23, paper: "dot", to: "/search", matches: under("/search") },
];

const parents: Partial<Record<BookPageId, { label: string; to: string }>> = {
  talks: { label: "值得聊聊", to: "/questions" },
  logs: { label: "生活记录", to: "/sources" },
  know: { label: "已有理解", to: "/knowledge" },
  dream: { label: "梦境", to: "/dreams" },
  dpoints: { label: "入梦点", to: "/dreams/points" },
  now: { label: "此刻", to: "/" },
};

export function bookPageAt(pathname: string, search = ""): BookPageDef | undefined {
  return bookPages.find((page) => page.matches(pathname, search));
}

export function bookPageById(id: BookPageId): BookPageDef | undefined {
  return bookPages.find((page) => page.id === id);
}

/** 上一级页面：返回链接的名字与目标地址。 */
export function bookParent(page: BookPageDef): { label: string; to: string } | undefined {
  return page.up ? parents[page.up] : undefined;
}

/** 页码靠后的一页在右手边：翻到它 是向前翻页，翻回来是向后翻页。 */
export function bookTurnDirection(from: BookPageDef, to: BookPageDef): TurnDirection {
  return to.folio < from.folio ? "backward" : "forward";
}

/** 生活记录的单篇阅读：来源页，或带着 ?from=source 的页面。 */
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
