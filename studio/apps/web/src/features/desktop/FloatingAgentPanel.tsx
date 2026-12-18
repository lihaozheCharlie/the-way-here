import { readPreference, writePreference } from "../../shared/preference-storage";
import { useDismissLayer } from "../../shared/use-dismiss-layer";
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import "./floating-agent-panel.css";
import { useI18n } from "../../shared/i18n";

const WIDTH_KEY = "the-way-here.agent-panel-width";
const MIN_WIDTH = 340;
const MAX_WIDTH = 760;

export function FloatingAgentPanel({ open, triggerRef, children, style, defaultWidth = 430 }: { open: boolean; triggerRef: RefObject<HTMLButtonElement | null>; children: ReactNode; style?: CSSProperties; defaultWidth?: number }) {
  const { t } = useI18n();
  const panelRef = useRef<HTMLElement>(null);
  const focusInside = useRef(false);
  const closedByPointer = useRef(false);
  useDismissLayer(open, reason => { closedByPointer.current = reason === "outside"; window.dispatchEvent(new Event("hide-inspector")); if (reason === "escape") triggerRef.current?.focus(); }, { priority: 0, element: panelRef, outside: true, ignore: triggerRef });
  // 合上时键盘焦点还在面板里的话，送回小狗身上：面板一合上就不能聚焦了，焦点会掉到页面底下。点面板外面合上的不算，那一下点在哪焦点就在哪。
  useEffect(() => {
    if (open) { closedByPointer.current = false; return; }
    const inside = focusInside.current;
    focusInside.current = false;
    if (inside && !closedByPointer.current) triggerRef.current?.focus();
  }, [open, triggerRef]);
  const id = useId();
  const [preferredWidth, setPreferredWidth] = useState(() => {
    try {
      const saved = Number(readPreference(WIDTH_KEY));
      return Number.isFinite(saved) && saved > 0 ? saved : defaultWidth;
    } catch { return defaultWidth; }
  });
  const [viewportWidth, setViewportWidth] = useState(window.innerWidth);
  const drag = useRef<{ pointerId: number; x: number; width: number } | null>(null);
  const [resizing, setResizing] = useState(false);
  const [showSavedWidth, setShowSavedWidth] = useState(false);
  useEffect(() => {
    if (!showSavedWidth) return;
    const timer = window.setTimeout(() => setShowSavedWidth(false), 1400);
    return () => window.clearTimeout(timer);
  }, [showSavedWidth]);
  const maxWidth = Math.max(0, Math.min(Math.max(MAX_WIDTH, preferredWidth), viewportWidth - 24));
  const minWidth = Math.min(MIN_WIDTH, maxWidth);
  const width = Math.min(preferredWidth, maxWidth);
  function updateWidth(value: number) {
    const next = Math.round(Math.max(minWidth, Math.min(maxWidth, value)));
    setPreferredWidth(next);
    try { writePreference(WIDTH_KEY, String(next)); } catch { /* Resizing also works without storage. */ }
  }
  useEffect(() => {
    const resize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  useEffect(() => {
    if (!open) { drag.current = null; setResizing(false); }
  }, [open]);

  return <><aside ref={panelRef} className={`desktop-inspector floating-agent-panel${open ? " is-open" : " is-collapsed"}${resizing ? " is-resizing" : ""}`} aria-label={t("AI 协作面板")} inert={!open} aria-hidden={!open} style={{ width, ...style }} onFocus={() => { focusInside.current = true; }} onBlur={(event) => { const next = event.relatedTarget; if (next && !event.currentTarget.contains(next)) focusInside.current = false; }}>
    <div className="agent-panel-resize" role="separator" tabIndex={open ? 0 : -1} aria-label={t("调整 Agent 对话宽度")} aria-orientation="vertical" aria-controls={id} aria-valuemin={minWidth} aria-valuemax={maxWidth} aria-valuenow={width} aria-valuetext={t("${width} 像素", { width })} title={t("拖动调整宽度，或使用左右方向键")}
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary) return;
        event.preventDefault();
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointerId: event.pointerId, x: event.clientX, width };
        setShowSavedWidth(false);
        setResizing(true);
      }}
      onPointerMove={event => {
        if (drag.current?.pointerId === event.pointerId) updateWidth(drag.current.width + drag.current.x - event.clientX);
      }}
      onPointerUp={event => {
        if (drag.current?.pointerId !== event.pointerId) return;
        updateWidth(drag.current.width + drag.current.x - event.clientX);
        drag.current = null;
        setResizing(false);
        event.currentTarget.releasePointerCapture(event.pointerId);
        setShowSavedWidth(true);
      }}
      onLostPointerCapture={() => { drag.current = null; setResizing(false); }}
      onPointerCancel={() => { drag.current = null; setResizing(false); }}
      onDoubleClick={() => updateWidth(defaultWidth)}
      onKeyDown={event => {
        const step = event.shiftKey ? 64 : 16;
        const next = event.key === "ArrowLeft" ? width + step : event.key === "ArrowRight" ? width - step : event.key === "Home" ? minWidth : event.key === "End" ? maxWidth : undefined;
        if (next !== undefined) { event.preventDefault(); updateWidth(next); }
      }} />
    {(resizing || showSavedWidth) && <div className="agent-panel-width-tip" aria-hidden="true">{showSavedWidth ? t("宽度已记住 · ${width}px", { width }) : `${width}px`}</div>}
    <div id={id} className="floating-agent-content">{children}</div>
  </aside>{!open && <button type="button" className="agent-relaunch" onClick={() => window.dispatchEvent(new Event("show-inspector"))}><span>{t("回到对话")}</span><span>{t("对话进行中")}</span></button>}</>;
}
