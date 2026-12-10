import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import { bookPageAt, bookTurnDirection, type BookPageDef, type BookPaper } from "../../shared/book/registry";
import { BookTurnContext, type BookTurn, type TurnDirection } from "../../shared/book/turn";

/** 与样式里 .turn-sheet 的翻页时长一致。 */
const TURN_MS = 950;
/** 页面安静下来这么久之后，留一份它的样子，给不经点击的翻页（返回手势、程序跳转）用。 */
const STILL_MS = 250;

type Leaf = { node: HTMLElement; scrolls: Array<[HTMLElement, number, number]> };

/** 留住这一页此刻的样子：输入过的内容、滚到的位置都在；去掉 id，免得和正页重复。 */
function clonePage(source: HTMLElement): Leaf {
  const node = source.cloneNode(true) as HTMLElement;
  const live = source.querySelectorAll("*");
  const copy = node.querySelectorAll("*");
  const scrolls: Leaf["scrolls"] = [];
  node.removeAttribute("id");
  for (let index = 0; index < live.length; index += 1) {
    const from = live[index]!;
    const to = copy[index]!;
    to.removeAttribute("id");
    if (from instanceof HTMLInputElement && to instanceof HTMLInputElement) {
      if (from.type !== "file") to.value = from.value;
      to.checked = from.checked;
    } else if ((from instanceof HTMLTextAreaElement || from instanceof HTMLSelectElement) && (to instanceof HTMLTextAreaElement || to instanceof HTMLSelectElement)) to.value = from.value;
    if (from instanceof HTMLElement && to instanceof HTMLElement && (from.scrollLeft || from.scrollTop)) scrolls.push([to, from.scrollLeft, from.scrollTop]);
  }
  node.setAttribute("aria-hidden", "true");
  node.setAttribute("inert", "");
  return { node, scrolls };
}

function mount(container: HTMLElement | null, leaf: Leaf | null) {
  if (!container) return;
  if (!leaf) { container.replaceChildren(); return; }
  container.replaceChildren(leaf.node);
  // 滚动位置要等进了文档才设得上。
  for (const [element, left, top] of leaf.scrolls) { element.scrollLeft = left; element.scrollTop = top; }
}

function reducedMotion(): boolean {
  return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

type PageLeaf = {
  base: RefObject<HTMLElement | null>;
  /** 页面有变化就重新留一份。 */
  keep: () => void;
  /** 拿走留着的那一份，之后要重新留。 */
  take: () => Leaf | null;
};

export function usePageLeaf(): PageLeaf {
  const base = useRef<HTMLElement>(null);
  const leaf = useRef<Leaf | null>(null);
  const stale = useRef(true);

  const keep = useCallback(() => {
    if (!stale.current && leaf.current) return;
    stale.current = false;
    leaf.current = base.current ? clonePage(base.current) : null;
  }, [base]);

  useEffect(() => {
    const page = base.current;
    if (!page) return;
    let timer = 0;
    const observer = new MutationObserver(() => {
      stale.current = true;
      window.clearTimeout(timer);
      timer = window.setTimeout(keep, STILL_MS);
    });
    observer.observe(page, { childList: true, subtree: true, characterData: true, attributes: true });
    return () => { observer.disconnect(); window.clearTimeout(timer); };
  }, [keep, base]);

  const take = useCallback(() => {
    const held = leaf.current;
    leaf.current = null;
    stale.current = true;
    return held;
  }, []);

  return { base, keep, take };
}

type TurnState = { id: number; direction: TurnDirection; depart: Leaf };

/** 翻页：向前翻是旧页留在翻页层上翻走，向后翻是旧页垫在下面、新页翻过来盖上。 */
function PageTurn({ turn, base, onDone }: { turn: TurnState; base: RefObject<HTMLElement | null>; onDone: () => void }) {
  const sheet = useRef<HTMLDivElement>(null);
  const under = useRef<HTMLDivElement>(null);
  const face = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    // 向后翻时新页已经在正页上，照它现在的样子翻过来。
    const arriving = turn.direction === "backward" && base.current ? clonePage(base.current) : null;
    mount(under.current, turn.direction === "backward" ? turn.depart : null);
    mount(face.current, arriving ?? turn.depart);
    const element = sheet.current!;
    void element.offsetWidth;
    element.classList.add("go");
    const timer = window.setTimeout(onDone, TURN_MS + 150);
    const end = (event: TransitionEvent) => { if (event.target === element && event.propertyName === "transform") onDone(); };
    element.addEventListener("transitionend", end);
    return () => { window.clearTimeout(timer); element.removeEventListener("transitionend", end); };
  }, [turn, base, onDone]);

  return <>
    {turn.direction === "backward" ? <div className="pg turn-under" ref={under} aria-hidden="true" /> : null}
    <div className={`turn-sheet ${turn.direction === "forward" ? "fwd" : "bwd"}`} ref={sheet} aria-hidden="true" onPointerDown={onDone}>
      <div className="face front" ref={face} />
      <div className="face back"><div className="pg blank" /></div>
    </div>
  </>;
}

type Seen = { key: string; page?: BookPageDef };

/** 书页与翻页层。换到另一页时翻页；翻页不锁点击，途中再点一下就直接落到目标页。 */
export function PageTurnHost({ base, keep, take, paper, inert, children }: { base: RefObject<HTMLElement | null>; keep: () => void; take: PageLeaf["take"]; paper: BookPaper; inert?: boolean; children: ReactNode }) {
  const location = useLocation();
  const navigationType = useNavigationType();
  const [turn, setTurn] = useState<TurnState | null>(null);
  const seen = useRef<Seen | null>(null);
  const explicit = useRef(false);
  const serial = useRef(0);

  useLayoutEffect(() => {
    const page = bookPageAt(location.pathname, location.search);
    const previous = seen.current;
    seen.current = { key: location.key, page };
    if (explicit.current) return;
    const depart = take();
    if (!depart || !previous?.page || !page || previous.page.id === page.id || navigationType === "REPLACE" || reducedMotion()) { setTurn(null); return; }
    serial.current += 1;
    setTurn({ id: serial.current, direction: bookTurnDirection(previous.page, page), depart });
  }, [location.key, location.pathname, location.search, navigationType, take]);

  useLayoutEffect(() => { explicit.current = false; });

  const requestTurn = useCallback<BookTurn>((direction, update) => {
    keep();
    const depart = take();
    explicit.current = true;
    update();
    if (!depart || reducedMotion()) { explicit.current = false; setTurn(null); return; }
    serial.current += 1;
    setTurn({ id: serial.current, direction, depart });
  }, [keep, take]);

  const done = useCallback(() => setTurn(null), []);

  return <BookTurnContext.Provider value={requestTurn}>
    <div className="pages">
      <main className={`pg base ${paper}`} id="main-content" tabIndex={-1} ref={base} inert={inert || undefined}>{children}</main>
      {turn ? <PageTurn key={turn.id} turn={turn} base={base} onDone={done} /> : null}
    </div>
  </BookTurnContext.Provider>;
}
