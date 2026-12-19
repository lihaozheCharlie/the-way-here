import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { HandText, Icon } from "../../shared/ui";
import { useDismissLayer } from "../../shared/use-dismiss-layer";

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
    // 等这一下操作落定再送回去：点外面合上时浏览器会先把焦点挪走。焦点落在了别的控件上就留给它，落在空白上才回到打开它的那个按钮。
    return () => { window.setTimeout(() => { if (document.activeElement === document.body) back?.focus(); }, 0); };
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
  phone: <><rect x="7" y="2.5" width="10" height="19" rx="2.5" /><path d="M11 18h2" /></>,
  appearance: <><circle cx="12" cy="12" r="9" /><path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" stroke="none" /></>,
  ai: <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z" />,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></>,
};

export function SheetIcon({ kind, size = 20 }: { kind: keyof typeof marks; size?: number }) {
  return <svg className="si" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{marks[kind]}</svg>;
}

export function SheetHeading({ kind, id, title, description }: { kind: keyof typeof marks; id: string; title: string; description: string }) {
  return <div className="sg-h"><SheetIcon kind={kind} /><div><h3 id={id}><HandText text={title} /></h3><p>{description}</p></div></div>;
}

export function SheetSwitch({ checked, label, onChange, disabled }: { checked: boolean; label: string; onChange: (next: boolean) => void; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={`sw${checked ? " on" : ""}`} onClick={() => onChange(!checked)}><i /></button>;
}

type Option<T extends string> = { value: T; label: ReactNode; hint?: string };

function choose<T extends string>(options: readonly Option<T>[], value: T): Option<T> {
  return options.find((option) => option.value === value) ?? options[0]!;
}

export function SheetSegmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly Option<T>[]; onChange: (next: T) => void }) {
  return <div className="seg" role="radiogroup" aria-label={label}>
    {options.map((option) => <button key={option.value} type="button" role="radio" aria-checked={option.value === value} className={option.value === value ? " on" : ""} onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>;
}

export function SheetChips<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T; options: readonly Option<T>[]; onChange: (next: T) => void; disabled?: boolean }) {
  const selected = choose(options, value);
  return <div className="sps-chips" role="radiogroup" aria-label={label}>
    {options.map((option) => <button key={option.value} type="button" role="radio" disabled={disabled} aria-checked={option.value === value} title={option.hint} className={`chip${option.value === selected.value ? " on" : ""}`} onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>;
}

export function SheetDepth({ label, value, options, onChange, disabled }: { label: string; value: string; options: readonly Option<string>[]; onChange: (next: string) => void; disabled?: boolean }) {
  const selected = choose(options, value);
  const at = options.indexOf(selected);
  return <div className="depth" role="radiogroup" aria-label={label}>
    {options.map((option, index) => <button key={option.value} type="button" role="radio" disabled={disabled} aria-checked={option.value === selected.value} className={`${index <= at ? "fill" : ""}${index === at ? " on" : ""}`} onClick={() => onChange(option.value)}><i /><span>{option.label}</span></button>)}
  </div>;
}
