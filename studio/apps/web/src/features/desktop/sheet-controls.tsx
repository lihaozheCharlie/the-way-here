import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../../shared/ui";
import { useDismissLayer } from "../../shared/use-dismiss-layer";

/**
 * 活页纸：摊在桌上的一张纸。开着的时候焦点留在纸里；有可以合上的叉时，
 * 点纸外面或者按 Esc 合上，一次 Esc 只合这一张纸，合上后焦点回到原来的地方。
 */
export function Sheet({ title, description, closeLabel, onClose, priority = 3, narrow = false, className = "", children }: {
  title: string; description?: string; closeLabel?: string; onClose?: () => void; priority?: number; narrow?: boolean; className?: string; children: ReactNode;
}) {
  const heading = useId();
  const sheet = useRef<HTMLDivElement>(null);
  const shut = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    (shut.current ?? sheet.current)?.focus();
    return () => back?.focus();
  }, []);
  useDismissLayer(Boolean(onClose), () => close.current?.(), { priority, element: sheet, outside: true });

  function keepFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Tab") return;
    const focusable = [...event.currentTarget.querySelectorAll<HTMLElement>("button, input, select, textarea, a[href]")]
      .filter((element) => !element.matches(":disabled") && element.tabIndex >= 0 && element.offsetParent !== null);
    const first = focusable[0], last = focusable.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  return <div className={`sps-sheet${narrow ? " is-narrow" : ""}${className ? ` ${className}` : ""}`} role="dialog" aria-modal="true" aria-labelledby={heading} ref={sheet} tabIndex={-1} onKeyDown={keepFocus}>
    <i className="sps-tape" aria-hidden="true" />
    <header><div><h2 id={heading}>{title}</h2>{description ? <p>{description}</p> : null}</div>
      {onClose ? <button type="button" className="sps-close" aria-label={closeLabel} title={closeLabel} ref={shut} onClick={onClose}><Icon name="close" size={18} /></button> : null}</header>
    {children}
  </div>;
}

/** 盖在整张桌子上的那一层，点纸外面就合上。纸挂在 body 下，不被书页的缩放和旋转框住。 */
export function SheetOnDesk({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  return createPortal(<div className="sbd show" onClick={(event) => { if (event.target === event.currentTarget) close.current(); }}>{children}</div>, document.body);
}

const marks = {
  library: <><path d="M5 4h13v17H7a2 2 0 0 1-2-2z" /><path d="M9 8h5M5 17a2 2 0 0 1 2-2h11" /></>,
  language: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" /></>,
  notification: <path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0" />,
  keyboard: <><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M7 10h.01M11 10h.01M15 10h.01M8 14h8" /></>,
  update: <path d="M20 11a8 8 0 0 0-14-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14 4l2-2M20 20v-5h-5" />,
  storage: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  ai: <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z" />,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></>,
};

/** 活页纸上的小图标：一根细线画出来的，和纸上其它线条一样粗细。 */
export function SheetIcon({ kind, size = 20 }: { kind: keyof typeof marks; size?: number }) {
  return <svg className="si" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{marks[kind]}</svg>;
}

/** 活页纸上一组的小标题：图标、手写的标题和一句说明。 */
export function SheetHeading({ kind, id, title, description }: { kind: keyof typeof marks; id: string; title: string; description: string }) {
  return <div className="sg-h"><SheetIcon kind={kind} /><div><h3 id={id}>{title}</h3><p>{description}</p></div></div>;
}

/** 活页纸上的开关。按下去才换边，不用原生复选框的样子。 */
export function SheetSwitch({ checked, label, onChange, disabled }: { checked: boolean; label: string; onChange: (next: boolean) => void; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={`sw${checked ? " on" : ""}`} onClick={() => onChange(!checked)}><i /></button>;
}

type Option<T extends string> = { value: T; label: ReactNode; hint?: string };

function choose<T extends string>(options: readonly Option<T>[], value: T): Option<T> {
  return options.find((option) => option.value === value) ?? options[0]!;
}

/** 活页纸上二选一、三选一的那一格。 */
export function SheetSegmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly Option<T>[]; onChange: (next: T) => void }) {
  return <div className="seg" role="radiogroup" aria-label={label}>
    {options.map((option) => <button key={option.value} type="button" role="radio" aria-checked={option.value === value} className={option.value === value ? " on" : ""} onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>;
}

/** 活页纸上的胶囊选项：选中的那颗涂满墨。选项多了自己换行。 */
export function SheetChips<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T; options: readonly Option<T>[]; onChange: (next: T) => void; disabled?: boolean }) {
  const selected = choose(options, value);
  return <div className="sps-chips" role="radiogroup" aria-label={label}>
    {options.map((option) => <button key={option.value} type="button" role="radio" disabled={disabled} aria-checked={option.value === value} title={option.hint} className={`chip${option.value === selected.value ? " on" : ""}`} onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>;
}

/** 思考深度：一排圆点，选到哪一颗，前面的一起涂满。 */
export function SheetDepth({ label, value, options, onChange, disabled }: { label: string; value: string; options: readonly Option<string>[]; onChange: (next: string) => void; disabled?: boolean }) {
  const selected = choose(options, value);
  const at = options.indexOf(selected);
  return <div className="depth" role="radiogroup" aria-label={label}>
    {options.map((option, index) => <button key={option.value} type="button" role="radio" disabled={disabled} aria-checked={option.value === selected.value} className={`${index <= at ? "fill" : ""}${index === at ? " on" : ""}`} onClick={() => onChange(option.value)}><i /><span>{option.label}</span></button>)}
  </div>;
}
