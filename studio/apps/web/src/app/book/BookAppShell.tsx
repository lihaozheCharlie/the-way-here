import { usePanelPreference } from "../../shared/use-panel-preference";
import { useRememberedWindow } from "../../shared/use-remembered-preview";
import { FloatingAgentPanel } from "../../features/desktop/FloatingAgentPanel";
import { ConversationWindow } from "../../features/desktop/ConversationWindow";
import { useDesktopNotifications } from "../../features/desktop/use-desktop-notifications";
import { CommandPalette } from "../../features/desktop/CommandPalette";
import { BookPreferences } from "../../features/desktop/BookPreferences";
import { settingsTabSearch, useSettingsTab, type SettingsTab } from "../../features/desktop/settings-tabs";
import { appearanceSettingsRoute, bookReturn, bookReturnState, type AppearanceSwitch } from "../../features/desktop/appearance-switch";
import { SheetOnDesk } from "../../features/desktop/sheet-controls";
import { Privacy } from "../../features/desktop/Privacy";
import { useUpdatePreparation } from "../../shared/update-readiness";
import { ModelOnboarding } from "../../features/desktop/BookModelOnboarding";
import { QuickCapture } from "../../features/desktop/BookQuickCapture";
import { useInspector } from "../../features/desktop/InspectorContext";
import { AgentDock } from "../../features/collaboration/Collaboration";
import { openDesktopWindow, type DesktopCommand } from "../../features/desktop/bridge";
import { Dreams } from "../../features/dreams/BookDreams";
import { Predictions } from "../../features/predictions/BookPredictions";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import type { VaultInfo } from "@the-way-here/shared";
import { api } from "../../api";
import { useApi } from "../../shared/use-api";
import { navigation } from "../config";
import { desktopWindowTitle } from "../window-title";
import { isSourceDocument, pageIdFromPathname, type LoadedReader } from "../navigation-state";
import { ReaderLocationProvider } from "../../features/knowledge/reader-location";
import { type ReturnContext } from "../../shared/routing";
import { shortcutSuppressed } from "../shortcut-guards";
import { ConfirmDeleteDialog } from "../../shared/ConfirmDeleteDialog";
import { TruncatedTextTooltip } from "../../shared/TruncatedTextTooltip";
import { Icon } from "../../shared/ui";
import { OrganizedSources } from "../../features/sources/Sources";
import { BookRecordPage, BookRecords } from "../../features/sources/BookRecords";
import { BookInsight, InsightRedirect } from "../../features/knowledge/BookInsight";
import { BookKnow } from "../../features/knowledge/BookKnow";
import { BookTalk } from "../../features/overview/BookTalk";
import { BookTalks } from "../../features/overview/BookTalks";
import { TableOfContents } from "../../features/overview/TableOfContents";
import { BookNow } from "../../features/overview/BookNow";
import { BookOrganize } from "../../features/overview/BookOrganize";
import { Letters } from "../../features/knowledge/BookLetters";
import { Reader } from "../../features/knowledge/Reader";
import { BookPeople } from "../../features/knowledge/BookPeople";
import { BookReadPage } from "../../features/knowledge/BookReadPage";
import { SearchResults } from "../../features/knowledge/BookSearchResults";
import { BookTimeline } from "../../features/knowledge/BookTimeline";
import { BookCreateKnowledgeBaseDialog, BookDemoKnowledgeBaseNotice } from "../../features/knowledge-bases/BookKnowledgeBaseOnboarding";
import { NotebookList } from "../../features/knowledge-bases/NotebookList";
import { ActiveLibraryProvider, demoLibraryLabel, tr, useI18n } from "../../shared/i18n";
import { bookPageAt, isRecordPath, type BookPageDef } from "../../shared/book/registry";
import { bookStartsClosed, bookStateWriter, readBookState, rememberBookState } from "../../shared/book/book-state";
import { BookNotices } from "../../shared/book/BookPage";
import { BookCompanion, companionPaperStyle } from "./BookCompanion";
import { resumeDiaryRun, useDiaryRunState } from "../../features/overview/useDiaryRun";
import { useDraftLength } from "../../features/overview/capture-draft-signal";
import { BookShell, type BookLibrary } from "./BookShell";
import { setCompanionAgentAvailable } from "./companion-bubble";
import { LegacyBookPage } from "./LegacyBookPage";

type KnowledgeBaseSummary = VaultInfo["knowledgeBases"][number];

const libraryLabelKey = "the-way-here.library-label";
const utilityRoutes = ["/capture", "/preferences", "/privacy", "/conversation"];

function readRememberedLibraryLabel() {
  try { return sessionStorage.getItem(libraryLabelKey) || ""; } catch { return ""; }
}

export function BookAppShell({ revision }: { revision: number }) {
  useUpdatePreparation();
  const { t, locale } = useI18n();
  const [vaultRetry, setVaultRetry] = useState(0);
  const { data: vault, error: vaultError } = useApi<VaultInfo>("/api/vault", revision + vaultRetry);
  const initialKnowledgeBase = useRef<string | undefined>(undefined);
  const explicitKnowledgeBaseNavigation = useRef(false);
  useEffect(() => {
    if (!vault) return;
    if (initialKnowledgeBase.current && initialKnowledgeBase.current !== vault.knowledgeBaseId) {
      if (explicitKnowledgeBaseNavigation.current) return;
      window.location.replace(location.pathname === "/capture" ? "/capture" : location.pathname === "/preferences" ? "/preferences" : "/");
    } else initialKnowledgeBase.current = vault.knowledgeBaseId;
  }, [vault?.knowledgeBaseId]);
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  // /preferences 这条路由上的页签记在地址上（设置窗口、浏览器）；盖在主窗口书上的那张活页纸用下面自己的状态。
  const [routeSettingsTab, chooseRouteSettingsTab] = useSettingsTab();
  const bookPage: BookPageDef | undefined = bookPageAt(location.pathname, location.search);
  const utilityWindow = utilityRoutes.includes(location.pathname);
  const detached = new URLSearchParams(location.search).has("detached");
  // 浏览器里从默认外观的偏好设置换回手记：地址还停在 /preferences，这条历史上记着换出去之前停在哪一页。
  // 那就回到那一页去，活页纸开着停在同一个页签上；这个窗口不在小窗口的页面上多停一帧。
  const settingsReturn = useRef(location.pathname === "/preferences" ? bookReturn(location.state) : undefined).current;
  // 随手记、偏好设置这些是单独的小窗口；从正文里摘出来的页面也是一张纸，不放进书里。
  const plain = (utilityWindow && !settingsReturn) || detached;
  const [closed, setClosed] = useState(() => !plain && bookStartsClosed(location.pathname, readBookState()));
  const openedBefore = useRef(!closed);
  // 他把书合上或者翻开，记下来：刷新之后照上次的样子。挂上去那一刻是合是开不记，头一回落在封皮上不算他合上的。
  // 随手记这类不放在书里的小窗口不算合上，不动这个记号。
  const bookState = useRef(bookStateWriter(closed));
  useEffect(() => { if (plain) return; const state = bookState.current(closed); if (state) rememberBookState(state); }, [closed, plain]);
  const { notice: dreamNotice, dismiss: dismissDreamNotice } = useDesktopNotifications(location.pathname, vault?.knowledgeBaseId);
  const readerReturnContext = location.state as ReturnContext | null;
  const [readerLocation, setReaderLocation] = useState<LoadedReader>();
  const loadedReader = readerLocation?.pageId === pageIdFromPathname(location.pathname) ? readerLocation : undefined;
  const isSourceReader = isSourceDocument(location.pathname, loadedReader, readerReturnContext?.returnTo, location.search);
  const searchWindow = useRememberedWindow("command-palette");
  const inspector = useInspector()!;
  const [agentOpen, setAgentOpen] = usePanelPreference("the-way-here.companion-open", false);
  const agentHostRef = useRef<HTMLButtonElement>(null);
  const [companionQuiet, setCompanionQuiet] = usePanelPreference("the-way-here.companion-quiet", false);
  const diary = useDiaryRunState(vault?.knowledgeBaseId ?? "");
  const draftLength = useDraftLength();
  useEffect(() => { resumeDiaryRun(vault?.knowledgeBaseId ?? ""); }, [vault?.knowledgeBaseId]);
  const libraryNameRef = useRef(readRememberedLibraryLabel() || "The Way Here");
  const openCapture = () => window.desktop ? void openDesktopWindow("/capture", "capture") : navigate("/capture");
  const [settingsOpen, setSettingsOpen] = useState(Boolean(settingsReturn));
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(() => settingsReturn ? routeSettingsTab : "general");
  useLayoutEffect(() => { if (settingsReturn) navigate(settingsReturn.to, { replace: true }); }, [settingsReturn, navigate]);
  // 齿轮和快捷键直接当点击处理函数用，会塞进来一个事件对象，所以它不收参数；要开哪一页走 openPreferencesOn。
  const openPreferencesOn = (tab: SettingsTab) => {
    if (!plain) { setSettingsTab(tab); setSettingsOpen(true); return; }
    const route = `/preferences${settingsTabSearch(tab)}`;
    if (window.desktop) void openDesktopWindow(route, "settings"); else navigate(route);
  };
  const openPreferences = () => openPreferencesOn("general");
  const closePreferences = () => { setSettingsOpen(false); document.querySelector<HTMLButtonElement>(".ltabs .gear")?.focus(); };
  // 盖在书上的活页纸要换到默认外观：默认外观的偏好设置是单独的一页，这张活页纸随旧外壳一起没了，得给它找个去处。
  const leaveSettingsSheet: AppearanceSwitch = {
    // 浏览器里只有一个窗口：先把它换到偏好设置那一页（这条历史上记下回到哪一页），再换外观。
    before: () => { if (!window.desktop) navigate(appearanceSettingsRoute, { replace: true, state: bookReturnState(`${location.pathname}${location.search}`) }); },
    // 桌面端：偏好存下之后打开设置窗口，新窗口一启动读到的就是默认外观；主窗口留在原来那一页，换成默认外观的样子。
    after: () => { if (window.desktop) void openDesktopWindow(appearanceSettingsRoute, "settings"); },
    restoreFocus: !window.desktop,
  };
  const [knowledgeBaseSwitching, setKnowledgeBaseSwitching] = useState(false);
  const [switchingKnowledgeBaseName, setSwitchingKnowledgeBaseName] = useState("");
  const [knowledgeBaseError, setKnowledgeBaseError] = useState("");
  const [createKnowledgeBaseOpen, setCreateKnowledgeBaseOpen] = useState(false);
  // Only the desktop app can pick a folder; the browser build has no native picker.
  const canOpenExisting = Boolean(window.desktop?.openStorage);
  const [deleteKnowledgeBaseTarget, setDeleteKnowledgeBaseTarget] = useState<KnowledgeBaseSummary>();

  function openBook() {
    setClosed(false);
    // 刚 launch 时停在「此刻」，翻开先见目录；之后再翻开回到原来那一页。
    if (!openedBefore.current) {
      openedBefore.current = true;
      if (location.pathname === "/") navigate("/toc", { replace: true });
    }
  }

  function closeBook() {
    setClosed(true);
  }

  useEffect(() => {
    const show = () => setAgentOpen(true);
    const hide = () => setAgentOpen(false);
    window.addEventListener("show-inspector", show); window.addEventListener("hide-inspector", hide);
    return () => { window.removeEventListener("show-inspector", show); window.removeEventListener("hide-inspector", hide); };
  }, []);

  // 活页纸开着的时候它是一层模态：焦点留在纸上（刚换完外观时焦点正接回选中的卡片），不跟着换页挪到书页上。
  const sheetHoldsFocus = useRef(Boolean(settingsReturn));
  useEffect(() => { sheetHoldsFocus.current = settingsOpen; }, [settingsOpen]);
  useEffect(() => {
    if (sheetHoldsFocus.current) return;
    if (navigationType !== "POP") document.getElementById("main-content")?.scrollTo({ top: 0 });
    document.getElementById("main-content")?.focus({ preventScroll: true });
  }, [location.pathname, navigationType]);

  useEffect(() => {
    if (plain) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      const active = document.activeElement;
      // 焦点落在页里的某个控件上时，Escape 归那个控件。
      if (active && active !== document.body && !active.matches("#main-content, .tabs, .home, .ltabs, .ribbon")) return;
      // 先让开着的弹层处理这一下；没人用才回到目录。
      window.setTimeout(() => {
        if (event.defaultPrevented) return;
        if (location.pathname === "/toc") closeBook(); else navigate("/toc");
      }, 0);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [plain, location.pathname, navigate]);

  async function switchKnowledgeBase(knowledgeBaseId: string, destinationAfterSwitch?: string) {
    if (!vault || knowledgeBaseId === vault.knowledgeBaseId || knowledgeBaseSwitching) return;
    const nextKnowledgeBase = vault.knowledgeBases.find((item) => item.id === knowledgeBaseId);
    setKnowledgeBaseSwitching(true);
    setSwitchingKnowledgeBaseName(nextKnowledgeBase?.name ? demoLibraryLabel(nextKnowledgeBase.id, locale, nextKnowledgeBase.name) : t("所选笔记本"));
    setKnowledgeBaseError("");
    explicitKnowledgeBaseNavigation.current = true;
    try {
      await api<{ ok: boolean; knowledgeBaseId: string }>("/api/vault/select", {
        method: "POST",
        body: JSON.stringify({ knowledgeBaseId }),
      });
      let destination = location.pathname;
      if (destination.startsWith("/page/")) destination = isSourceReader ? "/sources" : "/knowledge";
      else if (destination.startsWith("/focus/")) destination = "/questions";
      else if (destination.startsWith("/dreams/")) destination = "/dreams";
      window.location.assign(destinationAfterSwitch ?? destination);
    } catch (reason: any) {
      explicitKnowledgeBaseNavigation.current = false;
      setKnowledgeBaseSwitching(false);
      // 连不上服务时浏览器只给一句「Failed to fetch」，照原样摆出来没人看得懂。
      setKnowledgeBaseError(reason instanceof Error && reason.message === "Failed to fetch" ? t("没能连上服务，没有切换。请确认应用还在运行，再试一次。") : String(reason?.message ?? reason));
    }
  }

  async function createKnowledgeBase(name: string) {
    setKnowledgeBaseSwitching(true);
    setSwitchingKnowledgeBaseName(name);
    setKnowledgeBaseError("");
    explicitKnowledgeBaseNavigation.current = true;
    try {
      await api<{ id: string; name: string; knowledgeBaseId: string }>("/api/vault", {
        method: "POST",
        body: JSON.stringify({ name }),
      });
      window.location.assign("/");
    } catch (reason: any) {
      explicitKnowledgeBaseNavigation.current = false;
      setKnowledgeBaseSwitching(false);
      throw reason;
    }
  }

  /** The main process picks the folder and confirms; the page reloads into the library that is active now. */
  async function openExistingKnowledgeBase() {
    if (!window.desktop?.openStorage || knowledgeBaseSwitching) return;
    setKnowledgeBaseError("");
    try {
      // Null means the folder picker or the confirmation was cancelled.
      if (!await window.desktop.openStorage()) return;
      explicitKnowledgeBaseNavigation.current = true;
      window.location.assign("/");
    } catch (reason: any) {
      explicitKnowledgeBaseNavigation.current = false;
      setKnowledgeBaseError(reason.message || t("笔记本未能打开"));
    }
  }

  async function deleteKnowledgeBase() {
    if (!deleteKnowledgeBaseTarget) return;
    explicitKnowledgeBaseNavigation.current = true;
    try {
      await api<{ id: string; name: string; fallbackId: string }>(`/api/vault/${encodeURIComponent(deleteKnowledgeBaseTarget.id)}`, { method: "DELETE" });
      window.location.assign("/");
    } catch (reason: any) {
      explicitKnowledgeBaseNavigation.current = false;
      throw reason;
    }
  }

  function closeDeleteKnowledgeBaseDialog() {
    setDeleteKnowledgeBaseTarget(undefined);
  }

  useEffect(() => {
    function command(value: DesktopCommand) {
      if (shortcutSuppressed(value, document.activeElement)) return;
      if (value === "search") searchWindow.show();
      else if (value === "inspector") setAgentOpen(!agentOpen);
      else if (value === "capture") openCapture();
      else if (value === "settings") openPreferences();
      else if (value === "import") navigate("/sources?import=true");
      else if (value === "predict-self") navigate("/predict-self");
      else if (value === "back") navigate(-1);
      else if (value === "forward") navigate(1);
      else if (value === "focus") {
        const params = new URLSearchParams({ detached:"true", title:inspector.context.title });
        const run = document.querySelector<HTMLElement>(".context-agent-panel")?.dataset.runId;
        if (run) params.set("run",run);
        if (inspector.context.pageId) params.set("pageId",inspector.context.pageId);
        void openDesktopWindow(`/conversation?${params}`, "focus");
      }
      else if (value === "detach") {
        const params = new URLSearchParams(location.search); params.set("detached", "true");
        void openDesktopWindow(`${location.pathname}?${params}`, "reader");
      } else if (value === "open-knowledge-base") {
        void openExistingKnowledgeBase();
      } else if (value.startsWith("knowledge-base:")) {
        const item = vault?.knowledgeBases[Number(value.split(":")[1]) - 1];
        if (item) void switchKnowledgeBase(item.id);
      }
    }
    const prefs = (event: Event) => openPreferencesOn((event as CustomEvent).detail === "ai" ? "ai" : "general");
    window.addEventListener("open-preferences", prefs);
    const unsubscribe = window.desktop?.onCommand(command);
    const keyboard = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.isComposing) return;
      let action: DesktopCommand | undefined;
      if (event.key.toLowerCase() === "k") action = "search";
      if (event.key === ",") action = "settings";
      if (event.key.toLowerCase() === "n") action = "capture";
      if (event.key.toLowerCase() === "o") action = "import";
      if (event.altKey && event.key.toLowerCase() === "i") action = "inspector";
      if (event.key === "Enter") action = "detach";
      if (event.shiftKey && event.key.toLowerCase() === "f") action = "focus";
      if (/^[1-9]$/.test(event.key)) action = `knowledge-base:${Number(event.key)}`;
      if (!action) return;
      event.preventDefault();
      if (shortcutSuppressed(action, event.target)) return;
      command(action);
    };
    // Native accelerators are handled by the application menu, once per key press.
    if (!window.desktop) window.addEventListener("keydown", keyboard);
    return () => { unsubscribe?.(); window.removeEventListener("open-preferences", prefs); window.removeEventListener("keydown", keyboard); };
  }, [location.pathname, location.search, vault, inspector.context, agentOpen]);

  const personalKnowledgeBase = vault?.knowledgeBases.find((item) => item.id.toLowerCase() !== "demo");
  const dreamLibraryId = new URLSearchParams(location.search).get("knowledgeBaseId");
  const dreamLibrary = vault?.knowledgeBases.find(item => item.id === dreamLibraryId);

  const nextLibraryName = vault ? demoLibraryLabel(vault.knowledgeBaseId, locale, vault.name) : "";
  if (nextLibraryName) libraryNameRef.current = nextLibraryName;
  // 渲染时先记下，同一次渲染里的小柴就能读到，不用多走一轮。
  setCompanionAgentAvailable(vault?.agentAvailable ?? true);
  const libraryName = nextLibraryName || libraryNameRef.current;
  const utilityKind = location.pathname === "/capture" ? "capture" : utilityWindow ? "preferences" : null;
  const pageLabel = location.pathname === "/conversation" ? t("深入聊聊") : t(bookPage?.label ?? "");
  const windowTitle = desktopWindowTitle(pageLabel, libraryName, utilityKind);
  if (typeof document !== "undefined") document.title = windowTitle;
  useEffect(() => {
    document.title = windowTitle;
    if (!nextLibraryName) return;
    try { sessionStorage.setItem(libraryLabelKey, nextLibraryName); } catch { /* The title still updates in this session. */ }
  }, [windowTitle, nextLibraryName]);
  const vaultGate = vault ? null : vaultError
    ? <div className="knowledge-base-error" role="alert">{t("暂时无法读取知识库，请刷新重试。")} {tr(vaultError)} <button type="button" onClick={() => setVaultRetry(value => value + 1)}>{t("重试")}</button></div>
    : <p role="status">{t("正在打开知识库…")}</p>;
  const libraries: BookLibrary[] = (vault?.knowledgeBases ?? []).map((item) => ({ id: item.id, name: demoLibraryLabel(item.id, locale, item.name) }));
  const routes = <Routes>
    <Route path="/conversation" element={<ConversationWindow revision={revision} />} />
    {/* 浏览器里偏好设置占了整页，合上它就回手记；桌面端它自己是单独的窗口，合上归窗口管。
        正要回到书页去的这一帧地址还停在 /preferences：这一帧不渲染路由上的这张纸，不然它会和盖在书上的那张同时挂上一瞬间。 */}
    <Route path="/preferences" element={settingsReturn ? null : <SheetOnDesk onClose={() => { if (!window.desktop) navigate("/"); }}><BookPreferences revision={revision} tab={routeSettingsTab} onTabChange={chooseRouteSettingsTab}
      onClose={window.desktop ? undefined : () => navigate("/")}
      notebooks={vault ? <NotebookList vault={vault} disabled={knowledgeBaseSwitching} onSwitch={(id) => void switchKnowledgeBase(id)} onCreate={() => setCreateKnowledgeBaseOpen(true)} onDelete={setDeleteKnowledgeBaseTarget}
        onOpenExisting={canOpenExisting ? () => void openExistingKnowledgeBase() : undefined} /> : undefined} /></SheetOnDesk>} />
    <Route path="/privacy" element={<Privacy />} />
    <Route path="/capture" element={vault ? <QuickCapture key={vault.knowledgeBaseId} vault={vault} /> : vaultGate} />
    <Route path="/" element={vault ? <BookNow key={vault.knowledgeBaseId} revision={revision} knowledgeBaseId={vault.knowledgeBaseId} /> : vaultGate} />
    <Route path="/organize" element={vault ? <BookOrganize key={vault.knowledgeBaseId} revision={revision} knowledgeBaseId={vault.knowledgeBaseId} /> : vaultGate} />
    <Route path="/toc" element={<TableOfContents revision={revision} />} />
    <Route path="/dreams/*" element={!vault ? vaultGate
      : dreamLibraryId && dreamLibraryId !== vault.knowledgeBaseId ? <LegacyBookPage><div className="wr"><div className="dempty">
        <b>{dreamLibrary ? t("梦境在另一个知识库") : t("找不到这个梦境的知识库")}</b>
        {dreamLibrary ? <button type="button" className="btn" disabled={knowledgeBaseSwitching} onClick={() => void switchKnowledgeBase(dreamLibrary.id, location.pathname)}>
          {t("打开「${name}」中的梦境", { name: demoLibraryLabel(dreamLibrary.id, locale, dreamLibrary.name) })}
        </button> : <Link className="btn" to="/dreams">{t("返回梦境")}</Link>}
      </div></div></LegacyBookPage> : <Dreams key={vault.knowledgeBaseId} knowledgeBaseId={vault.knowledgeBaseId} />} />
    <Route path="/predict-self" element={vault ? <Predictions key={vault.knowledgeBaseId} knowledgeBaseId={vault.knowledgeBaseId} /> : vaultGate} />
    <Route path="/questions" element={<BookTalks key={vault?.knowledgeBaseId} revision={revision} libraryId={vault?.knowledgeBaseId ?? null} />} />
    <Route path="/sources" element={vault ? <BookRecords key={vault.knowledgeBaseId} revision={revision} /> : vaultGate} />
    <Route path="/sources/materials" element={<Navigate to="/sources" replace />} />
    <Route path="/sources/files" element={vault ? <LegacyBookPage><OrganizedSources key={vault.knowledgeBaseId} revision={revision} /></LegacyBookPage> : vaultGate} />
    <Route path="/knowledge" element={<BookKnow key={vault?.knowledgeBaseId} revision={revision} />} />
    <Route path="/focus/:topicId" element={<BookTalk key={vault?.knowledgeBaseId} revision={revision} libraryId={vault?.knowledgeBaseId ?? null} />} />
    <Route path="/insights" element={<BookInsight key={vault?.knowledgeBaseId} revision={revision} />} />
    <Route path="/timeline" element={<BookTimeline key={vault?.knowledgeBaseId} revision={revision} />} />
    <Route path="/relationships" element={<BookPeople revision={revision} />} />
    <Route path="/cards/personal-lines" element={<InsightRedirect kind="line" />} />
    <Route path="/cards/cycles" element={<InsightRedirect kind="loop" />} />
    <Route path="/cards/systems" element={<InsightRedirect kind="sys" />} />
    <Route path="/letters" element={<Letters key={vault?.knowledgeBaseId} revision={revision} />} />
    <Route path="/mental-models" element={<InsightRedirect kind="model" param="model" />} />
    <Route path="/search" element={<SearchResults key={vault?.knowledgeBaseId} revision={revision} libraryId={vault?.knowledgeBaseId ?? null} />} />
    <Route path="/page/*" element={new URLSearchParams(location.search).has("edit") ? <LegacyBookPage><Reader key={vault?.knowledgeBaseId} revision={revision} /></LegacyBookPage> : isRecordPath(location.pathname, location.search) ? <BookRecordPage key={vault?.knowledgeBaseId} revision={revision} knowledgeBaseId={vault?.knowledgeBaseId ?? ""} /> : <BookReadPage key={vault?.knowledgeBaseId} revision={revision} />} />
    <Route path="/wiki" element={<Navigate to="/knowledge" replace />} />
    <Route path="/understanding" element={<Navigate to="/knowledge" replace />} />
    <Route path="/understanding/overview" element={<Navigate to="/knowledge" replace />} />
    <Route path="/understanding/self" element={<Navigate to="/insights" replace />} />
    <Route path="/understanding/life" element={<Navigate to="/timeline" replace />} />
    <Route path="/understanding/people" element={<Navigate to="/relationships" replace />} />
    <Route path="/understanding/ahead" element={<Navigate to="/predict-self" replace />} />
    <Route path="/settings" element={<Navigate to="/preferences" replace />} />
    <Route path="/models" element={<Navigate to="/preferences?tab=ai" replace />} />
    <Route path="/collaboration" element={<Navigate to="/conversation" replace />} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </Routes>;
  const notices = <>
    {vault?.unavailableFiles ? <div className="content-pending-notice" role="status">
      {t("有 ${count} 个文件还没有下载到这台 Mac（可能正在从 iCloud 同步）。可以先阅读已有内容，等下载完成后再构建。", { count: vault.unavailableFiles })}
    </div> : null}
    {vault?.syncConflicts ? <div className="content-pending-notice" role="status">
      {t("检测到 ${count} 个同步冲突副本文件。请先在两台 Mac 上停止编辑，再到 Finder 中核对并保留其中一份；设置 → 存储中可以看到它们所在的目录。", { count: vault.syncConflicts })}
    </div> : null}
  </>;
  const demoNotice = !utilityWindow && vault?.knowledgeBaseId.toLowerCase() === "demo" ? <BookDemoKnowledgeBaseNotice
    hasPersonalKnowledgeBase={Boolean(personalKnowledgeBase)}
    onCreate={() => setCreateKnowledgeBaseOpen(true)}
    onOpenPersonal={() => personalKnowledgeBase && void switchKnowledgeBase(personalKnowledgeBase.id)}
  /> : null;
  return (
    <ReaderLocationProvider publish={setReaderLocation}><ActiveLibraryProvider id={vault?.knowledgeBaseId}><div className={`app-shell desktop-shell${plain ? " book-plain" : " book-app"}${utilityWindow ? " utility-window" : ""}${detached ? " detached-window" : ""}${window.desktop ? " native-desktop" : ""}`}>
      <a className="skip-link" href="#main-content">{t("跳到主要内容")}</a>
      {plain ? <>
        <header className="desktop-titlebar">
          <div className="desktop-window-space" aria-hidden="true" />
          <span className="desktop-window-title">{windowTitle}</span>
          {/* 桌面端的小窗口各有自己的去处；浏览器里随手记、偏好设置占了整页，给一条回手记的路。 */}
          {!window.desktop ? <button className="desktop-icon" aria-label={t("回到手记")} title={t("回到手记")} onClick={() => navigate("/")}><Icon name="back" size={17} /></button> : null}
          {!utilityWindow ? <button className="desktop-icon" aria-label={t("搜索与命令")} title={t("搜索与命令 ⌘K")} onClick={searchWindow.show}><Icon name="search" size={17} /></button> : null}
        </header>
        <main className="main-area" id="main-content" tabIndex={-1}>
          <div className="page-frame">
            {demoNotice}
            {routes}
          </div>
        </main>
      </> : <BookShell
        closed={closed}
        libraries={libraries}
        activeLibraryId={vault?.knowledgeBaseId}
        switching={knowledgeBaseSwitching}
        onOpen={openBook}
        onClose={closeBook}
        onSettings={openPreferences}
        onSelectLibrary={(id) => void switchKnowledgeBase(id)}
        onCreateLibrary={() => setCreateKnowledgeBaseOpen(true)}
        floating={<>
          {vault ? <BookCompanion closed={closed} page={bookPage} diary={diary} draftLength={draftLength} panelOpen={agentOpen} setPanelOpen={setAgentOpen}
            quiet={companionQuiet} setQuiet={setCompanionQuiet} triggerRef={agentHostRef}>
            <FloatingAgentPanel open={agentOpen && bookPage?.id !== "talk"} triggerRef={agentHostRef} defaultWidth={380} style={companionPaperStyle(t)}><AgentDock revision={revision} context={inspector.context} companionName={t("小柴")} /></FloatingAgentPanel>
          </BookCompanion> : null}
          {dreamNotice && !dreamNotice.route.startsWith(location.pathname + "?") && <aside className="dream-notice" aria-label={dreamNotice.title}>
            <strong role="status">{dreamNotice.title}</strong>
            <Link to={dreamNotice.route} onClick={dismissDreamNotice}>{dreamNotice.body}</Link>
            <button type="button" aria-label={t("关闭通知")} onClick={dismissDreamNotice}>×</button>
          </aside>}
        </>}
      >
        <BookNotices.Provider value={<>{notices}{demoNotice}</>}>{routes}</BookNotices.Provider>
      </BookShell>}
      {!utilityWindow ? <ModelOnboarding revision={revision} initialOpen={location.pathname === "/"} onOpenPreferences={openPreferences} /> : null}
      {knowledgeBaseSwitching ? <div className="knowledge-base-transition" role="status" aria-live="polite"><span />{t("正在打开「${name}」…", { name: switchingKnowledgeBaseName })}</div> : null}
      {knowledgeBaseError ? <div className="knowledge-base-error" role="alert">{tr(knowledgeBaseError)}</div> : null}
      {searchWindow.open ? <CommandPalette routes={navigation.flatMap(item => [{ title: item.label, to: item.to }, ...item.children.map(child => ({ title: child.label, to: child.to }))])} onClose={searchWindow.hide} onCapture={openCapture} onSettings={openPreferences} /> : null}
      {createKnowledgeBaseOpen ? <BookCreateKnowledgeBaseDialog onClose={() => setCreateKnowledgeBaseOpen(false)} onSubmit={createKnowledgeBase} onOpenExisting={canOpenExisting ? openExistingKnowledgeBase : undefined} /> : null}
      {deleteKnowledgeBaseTarget ? (() => {
        // Its content lives in a folder other devices may use: only this Mac forgets it.
        const external = vault?.externalKnowledgeBases?.includes(deleteKnowledgeBaseTarget.id) ?? false;
        const active = deleteKnowledgeBaseTarget.id === vault?.knowledgeBaseId;
        return <ConfirmDeleteDialog
          title={external ? t("从这台 Mac 移除这个笔记本？") : t("删除这个笔记本？")}
          description={external ? t("它的内容保存在工作区之外的文件夹里，文件不会被删除，其他 Mac 仍可继续使用。") : t("其中的生活记录和已有理解会从本机永久删除。")}
          itemName={demoLibraryLabel(deleteKnowledgeBaseTarget.id, locale, deleteKnowledgeBaseTarget.name)}
          impact={external
            ? (active ? t("这是当前打开的笔记本。移除后会自动打开另一个保留的笔记本。") : t("之后仍可以从同一个文件夹重新打开它。"))
            : (active ? t("这是当前打开的笔记本。删除后会自动打开另一个保留的笔记本；此操作不能撤销。") : t("这个笔记本的日记、导入材料和构建出的理解都会一起删除；此操作不能撤销。"))}
          confirmLabel={external ? t("从这台 Mac 移除") : t("删除笔记本")}
          onClose={closeDeleteKnowledgeBaseDialog}
          onConfirm={deleteKnowledgeBase}
        />;
      })() : null}
      {settingsOpen ? <SheetOnDesk onClose={closePreferences}><BookPreferences revision={revision} tab={settingsTab} onTabChange={setSettingsTab} onClose={closePreferences} leaveSheet={leaveSettingsSheet} notebooks={vault ? <NotebookList vault={vault} disabled={knowledgeBaseSwitching}
        onSwitch={(id) => { closePreferences(); void switchKnowledgeBase(id); }} onCreate={() => { closePreferences(); setCreateKnowledgeBaseOpen(true); }}
        onOpenExisting={canOpenExisting ? () => { closePreferences(); void openExistingKnowledgeBase(); } : undefined}
        onDelete={(knowledgeBase) => { closePreferences(); setDeleteKnowledgeBaseTarget(knowledgeBase); }} /> : undefined} /></SheetOnDesk> : null}
      <TruncatedTextTooltip />
    </div></ActiveLibraryProvider></ReaderLocationProvider>
  );
}
