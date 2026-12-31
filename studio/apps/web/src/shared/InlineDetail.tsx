import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { useNavigate } from "react-router-dom";
import { Icon } from "./ui";
import { tr } from "./i18n";
import { isPlainPrimaryClick } from "./page-preview";
import { useReturnContext } from "./routing";
import { useDismissLayer } from "./use-dismiss-layer";

type InlineDetailProps = {
  label: string;
  closeLabel?: string;
  className?: string;
  onClose: () => void;
  openFullHref?: string;
  returnFocusRef?: RefObject<HTMLElement | null>;
  header: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
};

export function InlineDetail({ label, closeLabel, className = "", onClose, openFullHref, returnFocusRef, header, actions, children }: InlineDetailProps) {
  const article = useRef<HTMLElement>(null);
  const navigate = useNavigate();
  const returnContext = useReturnContext();
  useDismissLayer(true, () => onClose(), { priority: 1, element: article });

  useEffect(() => {
    const target = returnFocusRef?.current ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    return () => {
      if (target?.isConnected) target.focus({ preventScroll: true });
    };
  }, [returnFocusRef]);

  return <article ref={article} className={`relationships-person-detail${className ? ` ${className}` : ""}`} aria-live="polite" aria-label={label}>
    {actions}
    <button type="button" className="relationships-detail-close" aria-label={closeLabel || tr("收起")} onClick={onClose}><Icon name="close" size={14} /></button>
    <header>{header}</header>
    {children}
    {openFullHref ? <div className="relationships-detail-foot">
      <a className="page-preview-open-full" href={openFullHref} onClick={(event) => {
        if (!isPlainPrimaryClick(event)) return;
        event.preventDefault();
        navigate(openFullHref, { state: returnContext });
      }}>{tr("打开整页")} ↗</a>
    </div> : null}
  </article>;
}
