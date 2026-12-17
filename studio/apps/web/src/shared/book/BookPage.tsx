import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { useI18n } from "../i18n";
import { bookPageById, bookParent, type BookPageId } from "./registry";
import type { ColumnPager } from "./paging";
import { useBookTurn } from "./turn";

export type BookPageProps = {
  page: BookPageId;
  title?: ReactNode;
  sub?: ReactNode;
  tools?: ReactNode;
  pager?: ColumnPager;
  /** 翻到头再翻时的去处：上一篇、下一篇；没有对应的一篇就不翻。 */
  neighbors?: { previous?: () => void; next?: () => void };
  back?: { label: string; to: string };
  children?: ReactNode;
  overlay?: ReactNode;
};

export const BookNotices = createContext<ReactNode>(null);

export function BookNoticeRow() {
  return <div className="notices">{useContext(BookNotices)}</div>;
}

/** 这一页自己的通知：接在应用级通知后面，还是落在页眉上方那一行，不占正文。 */
export function BookPageNotices({ value, children }: { value: ReactNode; children: ReactNode }) {
  const above = useContext(BookNotices);
  return <BookNotices.Provider value={<>{above}{value}</>}>{children}</BookNotices.Provider>;
}

const editable = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";

type FooterProps = { page: BookPageId; pager?: ColumnPager; neighbors?: BookPageProps["neighbors"] };

export function BookFooter({ page, pager, neighbors }: FooterProps) {
  const { t } = useI18n();
  const def = bookPageById(page);
  const turn = useBookTurn();

  function flip(direction: 1 | -1): void {
    if (!pager || !canFlip(direction)) return;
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
    {/* 翻到头用 aria-disabled 而不是 disabled：按钮还留着焦点，键盘不会一下掉到页面外面。 */}
    {pager ? <button type="button" onClick={() => flip(-1)} aria-disabled={canFlip(-1) ? undefined : "true"}>‹ {t("上一页")}</button> : <span />}
    <span className="fo">— {def?.folio} —{pager && pager.count > 1 ? <em className="pgi">{t("\u3000第 ${page} / ${count} 页", { page: pager.page + 1, count: pager.count })}</em> : null}</span>
    {pager ? <button type="button" onClick={() => flip(1)} aria-disabled={canFlip(1) ? undefined : "true"}>{t("下一页")} ›</button> : <span />}
  </div>;
}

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

export function BookPage({ page, title, sub, tools, pager, neighbors, back, overlay, children }: BookPageProps) {
  const { t } = useI18n();
  const def = bookPageById(page);
  const parent = back ?? (def ? bookParent(def) : undefined);
  const inner = useRef<HTMLDivElement>(null);
  // 浮层是正文区里的一张纸，只盖住标题以下。正文区的节点由各页自己渲染，打开浮层时找到它再送进去。
  const [body, setBody] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => { if (overlay) setBody(inner.current?.querySelector<HTMLElement>(":scope > .wr") ?? null); }, [overlay]);

  return <>
    <div className="in" ref={inner} data-book-layout={def?.layout}>
      <BookNoticeRow />
      <div className="top">
        <Link className="home" to="/toc">‹ {t("回到目录")}</Link>
        {parent ? <Link className="home" to={parent.to}>‹ {t(parent.label)}</Link> : null}
        <span className="tr">{tools}</span>
      </div>
      {title ? <div className="ph"><h2 className="h1">{title}</h2>{sub ? <div className="sub">{sub}</div> : null}</div> : null}
      {children}
      {overlay ? (body ? createPortal(overlay, body) : overlay) : null}
    </div>
    <BookFooter page={page} pager={pager} neighbors={neighbors} />
  </>;
}

export function PagerMore({ pager, className = "" }: { pager: ColumnPager; className?: string }) {
  const { t } = useI18n();
  const turn = useBookTurn();
  if (pager.page >= pager.count - 1) return null;
  const go = () => pager.setPage(pager.page + 1);
  return <button type="button" className={`more ${className}`} onClick={() => (turn ? turn("forward", go) : go())}>{t("接下页 ›")}</button>;
}
