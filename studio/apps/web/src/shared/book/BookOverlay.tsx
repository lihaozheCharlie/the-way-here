import { useEffect, useId, useRef, type ReactNode } from "react";
import { useI18n } from "../i18n";

type BookOverlayProps = {
  /** 标题上方的一行小注。 */
  note?: ReactNode;
  title: ReactNode;
  onClose: () => void;
  /** 正文；长内容由调用方用 useColumnPager 分栏。 */
  children?: ReactNode;
  /** 底部的一行字或几个操作。 */
  footer?: ReactNode;
  /** 追加到浮层上的类名，用来给它一个专门的版式。 */
  className?: string;
};

/** 盖在这一页上的一张纸：阅读原文、往期话题这类不打断翻书的操作。合上后焦点回到原处。 */
export function BookOverlay({ note, title, onClose, children, footer, className = "" }: BookOverlayProps) {
  const { t } = useI18n();
  const heading = useId();
  const shut = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose);
  const returnFocus = useRef<HTMLElement | null>(null);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    returnFocus.current = document.activeElement as HTMLElement | null;
    shut.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); returnFocus.current?.focus(); };
  }, []);
  return <div className={`ovl${className ? ` ${className}` : ""}`} role="dialog" aria-modal="true" aria-labelledby={heading}>
    <div className="ovh"><div>{note ? <div className="pencil-note">{note}</div> : null}<h3 id={heading}>{title}</h3></div><button type="button" className="lk" ref={shut} onClick={onClose}>{t("合上")}</button></div>
    <div className="ovb">{children}</div>
    {footer ? <div className="ovf">{footer}</div> : null}
  </div>;
}
