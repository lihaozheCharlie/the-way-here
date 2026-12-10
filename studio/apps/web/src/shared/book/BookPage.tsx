import { createContext, useContext, useEffect, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useI18n } from "../i18n";
import { bookPageById, bookParent, type BookPageId } from "./registry";
import type { ColumnPager } from "./paging";
import { useBookTurn } from "./turn";

export type BookPageProps = {
  page: BookPageId;
  title?: ReactNode;
  sub?: ReactNode;
  /** 标题行右侧：一句小注，或几项操作。 */
  tools?: ReactNode;
  /** 分栏阅读的页面：页脚出现上一页、下一页和页码。 */
  pager?: ColumnPager;
  /** 翻到头再翻时的去处：上一篇、下一篇；没有对应的一篇就不翻。 */
  neighbors?: { previous?: () => void; next?: () => void };
  /** 上一级因内容而异的页面（读的是理解还是记录）自己给出；不给就用页面上登记的那个。 */
  back?: { label: string; to: string };
  children?: ReactNode;
  /** 盖在这一页上的纸片：阅读原文、往期话题这类不打断翻书的操作。 */
  overlay?: ReactNode;
};

/** 这一刻要让人知道的系统消息（文件还在同步、用的是演示库），放在每一页的最上面。 */
export const BookNotices = createContext<ReactNode>(null);

/** 页边的一行系统小注（演示库、iCloud 还在同步）：写在页眉的位置，不占正文的地方。 */
export function BookNoticeRow() {
  return <div className="notices">{useContext(BookNotices)}</div>;
}

const editable = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";

type FooterProps = { page: BookPageId; pager?: ColumnPager; neighbors?: BookPageProps["neighbors"] };

/** 页脚：页码；分栏阅读的页面还有上一页、下一页。 */
export function BookFooter({ page, pager, neighbors }: FooterProps) {
  const { t } = useI18n();
  const def = bookPageById(page);
  const turn = useBookTurn();

  function flip(direction: 1 | -1): void {
    if (!pager) return;
    const target = pager.page + direction;
    if (target >= 0 && target < pager.count) {
      const go = () => pager.setPage(target);
      if (turn) turn(direction > 0 ? "forward" : "backward", go);
      else go();
      return;
    }
    const neighbor = direction > 0 ? neighbors?.next : neighbors?.previous;
    if (neighbor) neighbor();
  }

  const canFlip = (direction: 1 | -1) => Boolean(pager) && ((pager!.page + direction >= 0 && pager!.page + direction < pager!.count) || Boolean(direction > 0 ? neighbors?.next : neighbors?.previous));

  usePageKeys(pager ? (direction) => { if (canFlip(direction)) flip(direction); } : undefined);

  return <div className="pf">
    {pager ? <button type="button" onClick={() => flip(-1)} disabled={!canFlip(-1)}>‹ {t("上一页")}</button> : <span />}
    <span className="fo">— {def?.folio} —{pager && pager.count > 1 ? <em className="pgi">{t("\u3000第 ${page} / ${count} 页", { page: pager.page + 1, count: pager.count })}</em> : null}</span>
    {pager ? <button type="button" onClick={() => flip(1)} disabled={!canFlip(1)}>{t("下一页")} ›</button> : <span />}
  </div>;
}

/** 左右方向键翻页；正在输入、或有弹层在用方向键时不打扰。 */
export function usePageKeys(flip?: (direction: 1 | -1) => void) {
  useEffect(() => {
    if (!flip) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
      const target = event.target as HTMLElement | null;
      if (!target || target.closest(editable) || target.closest("[role='dialog']")) return;
      event.preventDefault();
      flip(event.key === "ArrowRight" ? 1 : -1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
}

/** 一页手记的骨架：左上角的返回、标题、正文，页脚的页码。 */
export function BookPage({ page, title, sub, tools, pager, neighbors, back, overlay, children }: BookPageProps) {
  const { t } = useI18n();
  const def = bookPageById(page);
  const parent = back ?? (def ? bookParent(def) : undefined);

  return <>
    <div className="in">
      <BookNoticeRow />
      <div className="top">
        <Link className="home" to="/toc">‹ {t("回到目录")}</Link>
        {parent ? <Link className="home" to={parent.to}>‹ {t(parent.label)}</Link> : null}
        <span className="tr">{tools}</span>
      </div>
      {title ? <div className="ph"><h2 className="h1">{title}</h2>{sub ? <div className="sub">{sub}</div> : null}</div> : null}
      {children}
      {overlay}
    </div>
    <BookFooter page={page} pager={pager} neighbors={neighbors} />
  </>;
}

/** 分栏底部的「接下页」：还有下一栏时才出现。 */
export function PagerMore({ pager, className = "" }: { pager: ColumnPager; className?: string }) {
  const { t } = useI18n();
  const turn = useBookTurn();
  if (pager.page >= pager.count - 1) return null;
  const go = () => pager.setPage(pager.page + 1);
  return <button type="button" className={`more ${className}`} onClick={() => (turn ? turn("forward", go) : go())}>{t("接下页 ›")}</button>;
}
