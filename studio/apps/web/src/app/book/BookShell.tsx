import { useCallback, useEffect, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { bookPageAt, bookTabFor, bookTabs, type BookTabId } from "../../shared/book/registry";
import { currentLocale, useI18n } from "../../shared/i18n";
import { leatherFor, volumeLabel } from "../../shared/book/volume";
import { PageTurnHost, usePageLeaf } from "./PageTurn";
import { updateNotice, useUpdates } from "../../features/desktop/AppUpdates";

/** 设计稿的舞台尺寸：书按它排版，再整体缩放到窗口里。 */
const STAGE_WIDTH = 1240;
const STAGE_HEIGHT = 800;

export type BookLibrary = { id: string; name: string };

export type BookShellProps = {
  closed: boolean;
  libraries: readonly BookLibrary[];
  activeLibraryId?: string;
  switching: boolean;
  onOpen: () => void;
  onClose: () => void;
  onSettings: () => void;
  onSelectLibrary: (id: string) => void;
  onCreateLibrary: () => void;
  floating?: ReactNode;
  children: ReactNode;
};

function fitScale(): number {
  const width = typeof window.innerWidth === "number" ? window.innerWidth : STAGE_WIDTH;
  const height = typeof window.innerHeight === "number" ? window.innerHeight : STAGE_HEIGHT;
  return Math.min(width / STAGE_WIDTH, height / STAGE_HEIGHT) * 0.98;
}

function useStageScale() {
  const [scale, setScale] = useState(fitScale);
  useEffect(() => {
    const fit = () => setScale(fitScale());
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  return scale;
}

const gearIcon = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>;
const shutIcon = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 3v18M13 8h3" /></svg>;

export function BookShell({ closed, libraries, activeLibraryId, switching, onOpen, onClose, onSettings, onSelectLibrary, onCreateLibrary, floating, children }: BookShellProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useI18n();
  const scale = useStageScale();
  const { base: pageBase, keep: keepPage, take: takePage } = usePageLeaf();
  const page = bookPageAt(location.pathname, location.search);
  const activeTab: BookTabId | undefined = page ? bookTabFor(page)?.id : undefined;
  const index = Math.max(0, libraries.findIndex((library) => library.id === activeLibraryId));
  const library = libraries[index];
  const stageStyle = { transform: `scale(${scale})`, "--lc": leatherFor(index) } as CSSProperties;
  const { state: updateState, actionError: updateFailed } = useUpdates();
  const update = updateNotice(updateState, updateFailed, t);

  const openWithKeyboard = useCallback((event: ReactKeyboardEvent) => {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOpen(); }
  }, [onOpen]);

  return <div className={`book-viewport${closed ? "" : " is-open"}`}>
    <div className="book-desk" aria-hidden="true" />
    <div className={`book-stage${currentLocale() === "en" ? " latin" : ""}`} style={stageStyle} data-book-page={page?.id} data-book-closed={closed ? "true" : "false"}>
      <div className={`book${closed ? " closed" : ""}`} onClickCapture={keepPage}>
        <div className="bshadow" aria-hidden="true" />
        <div className="ltabs">
          {/* 桌面端有更新时在齿轮上点一个红点，说明挂在它的名字上；点开就是偏好设置里的「应用更新」。 */}
          <button type="button" className="gear" aria-label={update ? `${t("偏好设置")} · ${update}` : t("偏好设置")} title={update ? `${t("偏好设置")} · ${update}` : t("偏好设置")} onClick={onSettings}>{gearIcon}{update ? <i className="update-dot" aria-hidden="true" /> : null}</button>
          <button type="button" className="shut" aria-label={t("合上笔记本")} title={t("合上笔记本")} inert={closed || undefined} onClick={onClose}>{shutIcon}</button>
        </div>
        <div className="board" aria-hidden="true"><i className="leather" /></div>
        <div className="spine" aria-hidden="true"><div className="cord" style={{ left: 20 }} /><div className="cord" style={{ left: 34 }} /></div>
        <div className="bopen" aria-hidden="true" />
        <PageTurnHost base={pageBase} keep={keepPage} take={takePage} paper={page?.paper ?? "lined"} inert={closed}>{children}</PageTurnHost>
        <button type="button" className="ribbon" aria-label={t("回到目录")} title={t("回到目录")} inert={closed || undefined} onClick={() => navigate("/toc")} />
        <nav className="tabs" id="main-navigation" aria-label={t("章节标签")} inert={closed || undefined}>
          {bookTabs.map((tab) => <button key={tab.id} type="button" className={`tab${tab.id === activeTab ? " on" : ""}`} data-tab={tab.id} style={{ minHeight: tab.height, backgroundColor: tab.color }} aria-current={tab.id === activeTab ? "page" : undefined} onClick={() => { if (location.pathname !== tab.to) navigate(tab.to); }}>{t(tab.label)}</button>)}
        </nav>
        <div className={`cover${closed ? "" : " open"}`} role="button" tabIndex={closed ? 0 : -1} aria-hidden={!closed} aria-label={t("翻开笔记")} onClick={onOpen} onKeyDown={openWithKeyboard}>
          <i className="leather" aria-hidden="true" /><i className="groove" aria-hidden="true" />
          <svg className="stitch" width={1160} height={720} viewBox="0 0 1160 720" aria-hidden="true"><rect x="19" y="20.6" width="1124" height="684" rx="10" fill="none" className="stitch-shadow" strokeWidth={3.4} strokeDasharray="11 7" /><rect x="19" y="19" width="1124" height="684" rx="10" fill="none" className="stitch-thread" strokeWidth={2.4} strokeLinecap="round" strokeDasharray="11 7" /><rect x="12" y="12" width="1138" height="698" rx="14" fill="none" className="stitch-edge" strokeWidth={1.2} /></svg>
          <div className="emb a">{"THE WAY HERE\u3000·\u3000NO."}{index + 1}</div>
          <div className="emb b">{t("我的人生笔记")}</div>
          <div className="emb r" aria-hidden="true" />
          <div className="emb c">{t("把生活记下来，慢慢读懂自己")}</div>
          <div className="plate">{t("知识库\u3000${name}", { name: library?.name ?? "" })}</div>
          <div className="band" aria-hidden="true" />
          <div className="tag" aria-hidden="true"><i /><b><span>{volumeLabel(index)}</span><small>VOL.{index + 1}</small></b></div>
        </div>
      </div>
      <div className="shelf" aria-label={t("我的笔记本")} inert={!closed || undefined}>
        {libraries.map((item, at) => <button key={item.id} type="button" className={`bk${item.id === activeLibraryId ? " on" : ""}`} style={{ "--c": leatherFor(at) } as CSSProperties} aria-label={item.name} aria-pressed={item.id === activeLibraryId} title={item.name} disabled={switching} onClick={() => { if (item.id !== activeLibraryId) onSelectLibrary(item.id); }}><span>{item.id.toLowerCase() === "demo" ? t("演示库") : spineLabel(item.name)}</span></button>)}
        <button type="button" className="bk add" aria-label={t("新建笔记本")} title={t("新建笔记本")} disabled={switching} onClick={onCreateLibrary}><span>＋</span></button>
      </div>
      <div className="hint" aria-hidden="true">{t("轻轻点一下，翻开笔记")}</div>
      {floating}
    </div>
    <div className="book-blinds" aria-hidden="true" />
    <div className="book-glow" aria-hidden="true" />
  </div>;
}

function spineLabel(name: string): string {
  const characters = Array.from(name.trim());
  return characters.length > 4 ? `${characters.slice(0, 3).join("")}…` : characters.join("");
}
