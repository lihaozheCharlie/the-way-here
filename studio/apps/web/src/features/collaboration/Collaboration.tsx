import { useUpdateGuard } from "../../shared/update-readiness";
import { isTerminalRunStatus } from "@the-way-here/shared";
import { TextArea, VoiceInputForTextArea } from "../../shared/form-controls";
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import type { ColumnRefs } from "../../shared/book/paging";
import type { AgentApprovalDecision, AgentOutputTarget, AgentQuote, DeletedAgentConversation, SourceRunContext, VaultInfo, WikiRun } from "@the-way-here/shared";
import { api } from "../../api";
import { useApi } from "../../shared/use-api";
import { ConfirmDeleteDialog } from "../../shared/ConfirmDeleteDialog";
import { resizeComposerTextarea } from "../../shared/composer-input";
import { Icon, Loading } from "../../shared/ui";
import { useDismissLayer } from "../../shared/use-dismiss-layer";
import { useRememberedWindow } from "../../shared/use-remembered-preview";
import { useAppearance } from "../../shared/appearance";
import { AgentComposerSettings, reasoningLabel, useAgentSelection, type AgentSettingsController } from "./AgentSettings";
import { AgentComposerSettings as BookAgentComposerSettings } from "./BookAgentSettings";
import { AgentAnswer, AgentMarkdown } from "./AgentAnswer";
import { JOURNEY_WRAP_UP_DISPLAY_PROMPT, JOURNEY_WRAP_UP_PROMPT, agentContextIdentity, attachedContextPrompt, boundAgentThreadForPage, boundAgentThreadForTopic, collaborationModes, contextPrompt, groupAgentThreads, isJourneyWrapUpRun, pendingSubmissionFor, plainPreview, resolveAgentAutoSubmission, resolveComposerMode, resolveRunContext, continuationModelSelection, runCommentary, runDisplayPrompt, runFinalAnswer, shouldSubmitAgentInput, visibleAgentAnswer, type AgentAttachedContext, type AgentAutoSubmission, type AgentContext, type AgentThread, type OpenContextAgentRequest } from "./model";
import { runActivity } from "./run-activity";
import { focusQuoteOnPage, quoteChips, quoteFollowUpPrefix, quotePrompt, type AgentIntent } from "./quote";
import { adoptRevision, keepRevision, undoRevision } from "./revision-actions";
import { revisionEditsOf, textDiff, type RevisionEdit } from "./revision";
import { useAgentStream } from "./use-agent-stream";
import { useI18n, currentLocale, demoLibraryLabel, translate, uiDateLocale } from "../../shared/i18n";

function tr(message: string, params?: Record<string, string | number | null | undefined>): string {
  return translate(currentLocale(), message, params);
}

type DockView = "compose" | "history";
type ConversationMode = "auto" | "chat" | "read" | "write";

function ModePicker({ mode, onChange }: { mode: ConversationMode; onChange: (mode: ConversationMode) => void }) {
  const { t } = useI18n();
  const labels: Record<ConversationMode, string> = { auto: t("自动模式"), chat: t("聊天模式"), read: t("Wiki 只读模式"), write: t("Wiki 写入模式") };
  const pickerRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(event.target as Node)) pickerRef.current.open = false;
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    return () => document.removeEventListener("pointerdown", closeOnOutsideClick);
  }, []);
  return <details ref={pickerRef} className="agent-mode-picker" onKeyDown={(event) => { if (event.key === "Escape") { pickerRef.current!.open = false; event.stopPropagation(); } }}>
    <summary aria-label={t("对话模式：${mode}", { mode: labels[mode] })}><Icon name="spark" size={13} /><span>{labels[mode]}</span><Icon name="down" size={12} /></summary>
    <div className="agent-mode-menu" role="group" aria-label={t("选择对话模式")}>{(Object.keys(labels) as ConversationMode[]).map((value) => <button key={value} type="button" className={value === mode ? "is-selected" : ""} aria-pressed={value === mode} onClick={() => { onChange(value); pickerRef.current!.open = false; }}>{labels[value]}{value === mode && <Icon name="check" size={13} />}</button>)}</div>
  </details>;
}

function modelChipLabel(agent: AgentSettingsController): string {
  const model = agent.runtimeId === "codex" ? agent.codexModels.find((entry) => entry.id === agent.model)?.displayName || agent.model : agent.selectedThirdPartyModel.displayName;
  return `${model} · ${reasoningLabel(agent.effort)}`;
}

/** 「聊聊」时输入框左下的模式：问问题，还是指出哪里不对。 */
function QuoteIntentPicker({ intent, onChange }: { intent: AgentIntent; onChange: (intent: AgentIntent) => void }) {
  const { t } = useI18n();
  const pickerRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(event.target as Node)) pickerRef.current.open = false;
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    return () => document.removeEventListener("pointerdown", closeOnOutsideClick);
  }, []);
  return <details ref={pickerRef} className={`agent-mode-picker agent-intent-picker intent-${intent}`} onKeyDown={(event) => { if (event.key === "Escape") { pickerRef.current!.open = false; event.stopPropagation(); } }}>
    <summary aria-label={t("对话模式：${mode}", { mode: intent === "fix" ? t("纠正观点") : t("聊天模式") })}><Icon name="spark" size={13} /><span>{intent === "fix" ? t("纠正观点") : t("聊天模式")}</span><Icon name="down" size={12} /></summary>
    <div className="agent-mode-menu" role="group" aria-label={t("选择对话模式")}>
      <button type="button" className={intent === "chat" ? "is-selected" : ""} aria-pressed={intent === "chat"} onClick={() => { onChange("chat"); pickerRef.current!.open = false; }}><span>{t("聊天模式")}</span>{intent === "chat" && <Icon name="check" size={13} />}</button>
      <button type="button" className={intent === "fix" ? "is-selected" : ""} aria-pressed={intent === "fix"} onClick={() => { onChange("fix"); pickerRef.current!.open = false; }}><span><b>{t("纠正观点")}</b><small>{t("说出你的看法，Agent 帮你改写")}</small></span>{intent === "fix" && <Icon name="check" size={13} />}</button>
    </div>
  </details>;
}

const PICK_LABEL = { line: "换一句聊", letter: "换一段聊", person: "换一块聊" };
const PICK_QUESTION = { line: "想聊这条里的哪一句？", letter: "想聊这封信的哪一段？", person: "想聊 TA 的哪一块？" };
const WIDEN_LABEL = { line: "聊整条", letter: "聊整封信", person: "聊整个人" };
const WHOLE_LABEL = { line: "整条主线", letter: "整封信", person: "这个人" };

/** 面板顶部的引用框：只带正在读的那一块；可以换一句，也可以放宽到整块。 */
function QuoteBox({ quote, focusKey, onFocusChange }: { quote: AgentQuote; focusKey?: string; onFocusChange: (key?: string) => void }) {
  const { t } = useI18n();
  const [picking, setPicking] = useState(false);
  useEffect(() => { setPicking(false); }, [quote.pageId, quote.title, quote.content]);
  const focus = quote.segments.find((segment) => segment.key === focusKey);
  return <div className="agent-quote" data-quote-kind={quote.kind}>
    <div className="agent-quote-meta">
      <span>{t("正在聊 · ${what}", { what: focus ? focus.label : t(WHOLE_LABEL[quote.kind]) })}</span>
      <span className="agent-quote-tools">
        {focus ? <button type="button" onClick={() => onFocusChange(undefined)}>{t(WIDEN_LABEL[quote.kind])}</button> : null}
        {quote.segments.length > 1 ? <button type="button" aria-expanded={picking} onClick={() => setPicking((value) => !value)}>{picking ? t("收起") : t(PICK_LABEL[quote.kind])}</button> : null}
      </span>
    </div>
    <blockquote>{focus ? focus.text : <><b>{quote.title}</b>{quote.excerpt ? <><br />{quote.excerpt}</> : null}</>}</blockquote>
    {picking ? <div className="agent-quote-picker">
      <div className="agent-quote-picker-label">{t(PICK_QUESTION[quote.kind])}</div>
      {quote.segments.map((segment) => <button type="button" key={segment.key} className={segment.key === focusKey ? "is-selected" : ""} onClick={() => { onFocusChange(segment.key); setPicking(false); }}>
        <b>{segment.label}</b><span>{segment.text}</span>
      </button>)}
    </div> : null}
  </div>;
}

/** 一轮纠正提议的卡片：原文、改为、理由；采纳之前不改任何内容。 */
function RevisionCard({ run, edits, runs, onRework, onChanged, onError }: { run: WikiRun; edits: RevisionEdit[]; runs: WikiRun[]; onRework?: () => void; onChanged: () => void; onError: (message: string) => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const decision = run.result?.revision?.decision;
  const letter = Boolean(run.outputTarget?.kind === "page-revision" && run.outputTarget.baseVersionId);
  async function act(kind: "adopt" | "keep" | "undo") {
    if (busy) return;
    setBusy(true);
    setNotice("");
    onError("");
    try {
      const result = kind === "adopt" ? await adoptRevision(run, runs) : kind === "keep" ? (await keepRevision(run), { failed: [] }) : await undoRevision(run);
      if (result.failed.length) { setNotice(t("页面上的原文已经变了，这一段没改成。可以重新聊聊这一句。")); return; }
      onChanged();
    } catch (reason: any) {
      onError(reason?.message || String(reason));
    } finally {
      setBusy(false);
    }
  }
  return <div className={`agent-revision${decision === "adopted" ? " is-adopted" : decision === "kept" ? " is-kept" : ""}`} data-revision-run={run.id}>
    {edits.map((edit, index) => {
      const line = textDiff(edit.original, edit.revised);
      return <div className="agent-revision-edit" key={index}>
        <div className="agent-revision-row is-old"><small>{t("原文")}</small><span>{line.prefix}<del>{line.removed}</del>{line.suffix}</span></div>
        <div className="agent-revision-row is-new"><small>{t("改为")}</small><span>{line.prefix}<ins>{line.added}</ins>{line.suffix}</span></div>
        {edit.reason ? <p className="agent-revision-why">{edit.reason}</p> : null}
      </div>;
    })}
    <div className="agent-revision-actions">
      {decision === "adopted" ? <>
        <span className="agent-revision-done">{t(letter ? "已改好，并存成这封信的新版本，原信保留在「历史版本」里。" : "已改好，页面上这句话已经更新。")}</span>
        <button type="button" disabled={busy} onClick={() => void act("undo")}>{t("撤销这次修改")}</button>
      </> : decision === "kept" ? <>
        <span className="agent-revision-done is-muted">{t("好，原文先保留。我把它标成「存疑」。")}</span>
        <button type="button" disabled={busy} onClick={() => void act("adopt")}>{t("还是采纳修改")}</button>
        <button type="button" disabled={busy} onClick={() => void act("undo")}>{t("清除存疑")}</button>
      </> : <>
        {decision === "undone" ? <span className="agent-revision-done is-muted">{t("已撤销这次修改。")}</span> : null}
        <button type="button" className="primary-action" disabled={busy} onClick={() => void act("adopt")}>{t("采纳修改")}</button>
        <button type="button" disabled={busy} onClick={() => void act("keep")}>{t("保持原样")}</button>
        {onRework && decision !== "undone" ? <button type="button" disabled={busy} onClick={onRework}>{t("再改改")}</button> : null}
      </>}
      {busy ? <span className="agent-revision-status" role="status">{t("正在处理…")}</span> : null}
      {notice ? <span className="agent-revision-status" role="status">{notice}</span> : null}
    </div>
  </div>;
}

/** 对话里的模型按钮和它的设置面板跟着外观走：默认外观是 main 的对话框，手记是活页纸；读设置、保存是同一份逻辑。 */
function AppearanceAgentComposerSettings(props: ComponentProps<typeof AgentComposerSettings>) {
  const [appearance] = useAppearance();
  return appearance === "book" ? <BookAgentComposerSettings {...props} /> : <AgentComposerSettings {...props} />;
}

function submitAgentFormOnEnter(event: React.KeyboardEvent<HTMLTextAreaElement>): void {
  if (!shouldSubmitAgentInput({ key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing })) return;
  event.preventDefault();
  event.currentTarget.form?.requestSubmit();
}

/** 页面自带的对话区把对话分栏翻页：分栏容器的两处引用，和放在对话正下方的一小块（「接下页」）。 */
export type PagedThread = { columns: ColumnRefs; below?: ReactNode };

/**
 * 请求带来的自动提交先在这里停一下，挡着它的东西（还在找回话题、设置还没读好…）让开了再发。
 * 停进来的请求本身是状态：面板本来就已经停在输入状态时，别的都不会变，只靠「又停进来一份」这一件事也要发出去。
 * 它记着自己是为哪一页停下的，翻到别的页以后，原来那一页的请求不再发。
 */
export function useAutoSubmission(page: string, waiting: boolean, send: (submission: AgentAutoSubmission) => void) {
  const [parked, setParked] = useState<{ page: string; submission: AgentAutoSubmission }>();
  // 已经翻到别的页了：为原来那一页停下的一份不再等，翻回来也不发。
  if (parked && parked.page !== page) setParked(undefined);
  useEffect(() => {
    if (!parked || waiting) return;
    setParked(undefined);
    send(parked.submission);
  }, [parked, waiting, send]);
  return {
    /** 现在停着、属于这一页的那一份。输入框里写着它的简称时，手动发送发的也是它。 */
    current: parked?.submission,
    park: useCallback((submission: AgentAutoSubmission | undefined, forPage: string) => setParked(submission ? { page: forPage, submission } : undefined), []),
    drop: useCallback(() => setParked(undefined), []),
  };
}

export function AgentDock({ revision, context, initialRunId = "", initialRequest, embedded = false, composePlaceholder, companionName, paged }: { revision: number; context: AgentContext; initialRunId?: string; initialRequest?: OpenContextAgentRequest; embedded?: boolean; composePlaceholder?: string; companionName?: string; paged?: PagedThread }) {
  const { data: vault, loading: vaultLoading } = useApi<VaultInfo>("/api/vault", revision);
  const [runListRevision, setRunListRevision] = useState(0);
  const { data: runList, loading: runsLoading, error: runsError } = useApi<WikiRun[]>("/api/runs", revision + runListRevision);
  const agent = useAgentSelection(revision);
  const [view, setView] = useState<DockView>(initialRunId ? "history" : "compose");
  const [draft, setDraft] = useState("");
  const [attachedContext, setAttachedContext] = useState<AgentAttachedContext>();
  const [runId, setRunId] = useState(initialRunId);
  const [topicRestore, setTopicRestore] = useState<"loading" | "error">();
  const topicRequestRef = useRef(0);
  const [historyReturnRunId, setHistoryReturnRunId] = useState("");
  const [mode, setMode] = useState<WikiRun["mode"]>(() => resolveComposerMode(context.defaultMode, context.defaultOutputTarget));
  const [conversationMode, setConversationMode] = useState<ConversationMode>("auto");
  const [outputTarget, setOutputTarget] = useState<AgentOutputTarget | undefined>(() => context.defaultOutputTarget);
  const [sourceContext, setSourceContext] = useState<SourceRunContext | undefined>(() => context.defaultSourceContext);
  const [runContextOverride, setRunContextOverride] = useState<AgentContext>();
  const [quote, setQuote] = useState<AgentQuote>();
  const [quoteFocus, setQuoteFocus] = useState<string>();
  const [agentIntent, setAgentIntent] = useState<AgentIntent>("chat");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  // applyRequest 会被事件监听长期持有；判断当前是否停在引用对话要读最新状态，不能读创建时的闭包。
  const quoteRef = useRef(quote);
  quoteRef.current = quote;
  const runIdRef = useRef(runId);
  runIdRef.current = runId;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const restoredContextRef = useRef("");
  const submittingRef = useRef(false);
  useUpdateGuard(() => !draft.trim() && !submitting);
  const threads = groupAgentThreads(runList || []);
  const contextIdentity = agentContextIdentity(context);
  const boundRunId = boundAgentThreadForPage(runList || [], context.pageId)?.latest.id || "";
  const { park, drop, current: parkedSubmission } = useAutoSubmission(contextIdentity,
    Boolean(topicRestore) || view !== "compose" || Boolean(runId) || submitting || vaultLoading || agent.loading || !vault?.agentAvailable,
    (submission) => { void startRun(submission.prompt, submission.mode, submission.outputTarget, submission.displayPrompt, submission.sourceContext, submission.contextOverride, "task"); });

  const applyRequest = useCallback((request: OpenContextAgentRequest, announce = true) => {
    const requestVersion = ++topicRequestRef.current;
    setTopicRestore(undefined);
    drop();
    if (announce) window.dispatchEvent(new Event("show-inspector"));
    restoredContextRef.current = contextIdentity;
    setError("");
    if (request.dropQuote) {
      const staleQuote = Boolean(quoteRef.current) || Boolean(runIdRef.current && (runList || []).find((item) => item.id === runIdRef.current)?.contextQuote);
      if (!staleQuote) return;
      setQuote(undefined);
      setQuoteFocus(undefined);
      setAgentIntent("chat");
      setRunId("");
      setHistoryReturnRunId("");
      setView("compose");
      setDraft("");
      setAttachedContext(undefined);
      setMode(resolveComposerMode(context.defaultMode, context.defaultOutputTarget));
      setConversationMode("auto");
      setOutputTarget(context.defaultOutputTarget);
      setSourceContext(context.defaultSourceContext);
      setRunContextOverride(undefined);
      focusQuoteOnPage(undefined, undefined);
      return;
    }
    if (request.runId) {
      setAttachedContext(undefined);
      const target = (runList || []).find((run) => run.id === request.runId);
      setQuote(target?.contextQuote);
      setQuoteFocus(target?.contextQuote?.focusKey);
      setAgentIntent("chat");
      setRunId(request.runId);
      setView("history");
      return;
    }
    setRunId("");
    setView(request.view || "compose");
    const requestedOutputTarget = request.outputTarget || (!request.autoSubmit ? context.defaultOutputTarget : undefined);
    const requestedSourceContext = request.sourceContext || (!request.autoSubmit ? context.defaultSourceContext : undefined);
    const resolvedRequest = { ...request, outputTarget: requestedOutputTarget, sourceContext: requestedSourceContext };
    const autoSubmission = request.view === "history" ? undefined : resolveAgentAutoSubmission(resolvedRequest, context.defaultMode);
    setDraft(request.prompt !== undefined ? autoSubmission?.displayPrompt || request.prompt : "");
    setAttachedContext(request.attachedContext);
    setQuote(request.quote);
    setQuoteFocus(request.quote?.focusKey);
    setAgentIntent(request.intent || "chat");
    if (request.quote) focusQuoteOnPage(request.quote.pageId, request.quote.focusKey);
    setMode(resolveComposerMode(request.mode || context.defaultMode, requestedOutputTarget, request.lockMode));
    setConversationMode(request.mode === "write" ? "write" : request.mode === "read" ? "read" : "auto");
    setOutputTarget(requestedOutputTarget);
    setSourceContext(requestedSourceContext);
    setRunContextOverride(request.contextOverride);
    park(autoSubmission, contextIdentity);
    if (request.attachedContext?.topicId) {
      const topic = request.attachedContext;
      setTopicRestore("loading");
      void Promise.all([api<WikiRun[]>("/api/runs"), vault ? Promise.resolve(vault) : api<VaultInfo>("/api/vault")]).then(([runs, boundVault]) => {
        if (topicRequestRef.current !== requestVersion) return;
        const previous = boundAgentThreadForTopic(runs, topic, boundVault.knowledgeBaseId);
        if (previous) {
          setRunId(previous.latest.id);
          setView("history");
          drop();
        }
        setRunListRevision((value) => value + 1);
        setTopicRestore(undefined);
      }).catch((reason: Error) => {
        if (topicRequestRef.current !== requestVersion) return;
        setError(tr("无法读取上次的聊天记录：${reason.message}", { "reason.message": reason.message }));
        setTopicRestore("error");
      });
    }
  }, [context.defaultMode, context.defaultOutputTarget, context.defaultSourceContext, contextIdentity, drop, park, runList, vault]);

  useEffect(() => {
    const openDock = (event: Event) => applyRequest((event as CustomEvent<OpenContextAgentRequest>).detail || {});
    window.addEventListener("open-context-agent", openDock);
    return () => window.removeEventListener("open-context-agent", openDock);
  }, [applyRequest]);

  // 页面自带的对话区不等点开：一挂上就带上这一页的话题，也不去叫开浮层。
  const opening = useRef(initialRequest);
  useEffect(() => {
    const request = opening.current;
    if (!request) return;
    opening.current = undefined;
    applyRequest(request, false);
  }, [applyRequest]);

  useEffect(() => () => { topicRequestRef.current += 1; }, []);
  const previousKnowledgeBaseRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (previousKnowledgeBaseRef.current && previousKnowledgeBaseRef.current !== vault?.knowledgeBaseId) {
      // Navigation only changes the visible conversation; the Run keeps its bound knowledge base.
      topicRequestRef.current += 1;
      setTopicRestore(undefined);
      setRunId("");
      setAttachedContext(undefined);
      setRunContextOverride(undefined);
      setQuote(undefined);
      setQuoteFocus(undefined);
      setAgentIntent("chat");
      restoredContextRef.current = "";
    }
    previousKnowledgeBaseRef.current = vault?.knowledgeBaseId;
  }, [vault?.knowledgeBaseId]);

  useLayoutEffect(() => {
    if (view === "compose" && !runId) resizeComposerTextarea(textareaRef.current);
  }, [draft, runId, view]);

  useEffect(() => {
    if (runsLoading || restoredContextRef.current === contextIdentity) return;
    // Background work belongs to its Run, independently of the page being browsed.
    restoredContextRef.current = contextIdentity;
    setDraft("");
    setAttachedContext(undefined);
    const restoredId = initialRunId || boundRunId;
    const restored = (runList || []).find((item) => item.id === restoredId);
    setQuote(restored?.contextQuote);
    setQuoteFocus(restored?.contextQuote?.focusKey);
    setAgentIntent("chat");
    setRunId(restoredId);
    setMode(resolveComposerMode(context.defaultMode, context.defaultOutputTarget));
    setConversationMode("auto");
    setOutputTarget(context.defaultOutputTarget);
    setSourceContext(context.defaultSourceContext);
    setRunContextOverride(undefined);
    setView(restoredId ? "history" : "compose");
    // Restore the bound conversation quietly; only an explicit action opens the dock.
    setError("");
  }, [boundRunId, context.defaultMode, context.defaultOutputTarget, context.defaultSourceContext, contextIdentity, runsLoading]);

  function startNewQuestion() {
    topicRequestRef.current += 1;
    setTopicRestore(undefined);
    setRunId("");
    setHistoryReturnRunId("");
    setView("compose");
    setDraft("");
    setAttachedContext(undefined);
    setQuote(undefined);
    setQuoteFocus(undefined);
    setAgentIntent("chat");
    setMode(resolveComposerMode(context.defaultMode, context.defaultOutputTarget));
    setConversationMode("auto");
    setOutputTarget(context.defaultOutputTarget);
    setSourceContext(context.defaultSourceContext);
    setRunContextOverride(undefined);
    setError("");
    drop();
  }

  function openRun(id: string) {
    const target = (runList || []).find((item) => item.id === id);
    setQuote(target?.contextQuote);
    setQuoteFocus(target?.contextQuote?.focusKey);
    setAgentIntent("chat");
    setRunId(id);
  }

  function changeQuoteFocus(key?: string) {
    setQuoteFocus(key);
    const shown = quote ?? (runId ? selectedRun?.contextQuote : undefined);
    if (shown) focusQuoteOnPage(shown.pageId, key);
  }

  function showHistory(returnToRunId = "") {
    topicRequestRef.current += 1;
    setTopicRestore(undefined);
    setHistoryReturnRunId(returnToRunId);
    setRunId("");
    setView("history");
  }

  function leaveHistory() {
    if (historyReturnRunId) {
      setRunId(historyReturnRunId);
      setHistoryReturnRunId("");
      return;
    }
    setView("compose");
  }

  async function deleteConversation(thread: AgentThread): Promise<void> {
    const deleted = await api<DeletedAgentConversation>(`/api/runs/${encodeURIComponent(thread.latest.id)}`, { method: "DELETE" });
    if (deleted.deletedRunIds.includes(runId)) startNewQuestion();
    setHistoryReturnRunId((current) => deleted.deletedRunIds.includes(current) ? "" : current);
    setRunListRevision((value) => value + 1);
  }

  async function startRun(requestText: string, requestedMode = mode, requestedOutputTarget = outputTarget, displayPrompt = requestText, requestedSourceContext = sourceContext, requestedContext = runContextOverride, framing: "conversation" | "task" = "conversation", quoted?: { quote: AgentQuote; focusKey?: string; intent: AgentIntent }) {
    const request = requestText.trim();
    if (requestedMode !== "validate" && !request) {
      setError(tr("先写下你想从哪里开始。"));
      return;
    }
    if (topicRestore || submittingRef.current || vaultLoading || agent.loading || !vault?.agentAvailable) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      const effectiveMode = quoted ? "read" : requestedMode;
      const selection = effectiveMode === "validate" ? undefined : await agent.save();
      const normalizedRequest = effectiveMode === "validate" ? request || tr("运行当前知识库的质量检查。") : request;
      const runContext: AgentContext = quoted
        ? { scope: quoted.quote.crumb.split(" › ")[0] || tr("已有理解"), title: quoted.quote.title, pageId: quoted.quote.pageId, summary: quoted.quote.excerpt, suggestions: [], defaultMode: "read" }
        : resolveRunContext(context, requestedContext, attachedContext);
      const prompt = quoted ? quotePrompt(quoted.quote, quoted.focusKey, quoted.intent, normalizedRequest) : conversationMode === "chat" ? normalizedRequest : contextPrompt(runContext, attachedContext ? attachedContextPrompt(attachedContext, normalizedRequest, framing) : normalizedRequest);
      const run = await api<WikiRun>("/api/runs", {
        method: "POST",
        body: JSON.stringify({
          mode: effectiveMode === "auto" && conversationMode !== "auto" ? conversationMode === "chat" ? "read" : conversationMode : effectiveMode,
          chatOnly: !quoted && effectiveMode === "auto" && conversationMode === "chat",
          prompt: effectiveMode === "validate" ? normalizedRequest : prompt,
          displayPrompt: displayPrompt.trim() || normalizedRequest,
          runtimeId: selection?.runtimeId,
          model: selection?.model,
          effort: selection?.effort,
          title: effectiveMode === "validate" ? tr("知识健康检查") : tr("处理：${runContext.title}", { "runContext.title": runContext.title }),
          sourceModule: effectiveMode === "validate" ? tr("系统检查") : runContext.scope.split(" · ")[0],
          outputTarget: quoted ? (requestedOutputTarget || { kind: "page-revision", pageId: quoted.quote.pageId, label: quoted.quote.title }) : requestedOutputTarget,
          sourceContext: quoted ? undefined : requestedSourceContext,
          contextPageId: quoted?.quote.pageId || runContext.pageId,
          contextQuote: quoted?.quote,
          contextTopicId: attachedContext?.topicId,
          knowledgeBaseId: vault?.knowledgeBaseId,
        }),
      });
      setRunListRevision((value) => value + 1);
      setRunId(run.id);
      setView("history");
      setDraft("");
      setAttachedContext(undefined);
    } catch (reason: any) {
      setError(reason.message);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  async function sendQuoteChip(chip: string) {
    if (!quote) return;
    if (agentIntent === "fix") {
      setDraft(chip);
      textareaRef.current?.focus();
      return;
    }
    await startRun(chip, "read", outputTarget, chip, sourceContext, runContextOverride, "conversation", { quote, focusKey: quoteFocus, intent: agentIntent });
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    // The composer shows a pending task's short label; sending it untouched must submit the task itself, not the label.
    const pending = pendingSubmissionFor(draft, parkedSubmission);
    if (pending) {
      drop();
      await startRun(pending.prompt, pending.mode, pending.outputTarget, pending.displayPrompt, pending.sourceContext, pending.contextOverride, "task");
      return;
    }
    if (quote) {
      await startRun(draft, "read", outputTarget, draft, sourceContext, runContextOverride, "conversation", { quote, focusKey: quoteFocus, intent: agentIntent });
      return;
    }
    await startRun(draft);
  }

  const selectedRun = runList?.find((candidate) => candidate.id === runId);
  const { t, locale } = useI18n();
  const [appearance] = useAppearance();
  const activeQuote = quote ?? (runId ? selectedRun?.contextQuote : undefined);
  const historyList = !runId && view === "history";
  const panelTitle = historyList ? t("聊过的事") : t("一起往下想");
  const conversationTitle = attachedContext?.title || (selectedRun?.contextTopicId ? runList?.filter((item) => item.contextTopicId === selectedRun.contextTopicId).at(-1)?.title.replace(/^处理：/, "") : undefined);
  const lookingAt = historyList ? panelTitle : conversationTitle || context.scope;
  const closeDock = () => embedded ? startNewQuestion() : new URLSearchParams(window.location.search).has("detached") ? window.close() : window.dispatchEvent(new Event("hide-inspector"));
  const submitDisabled = submitting || (mode !== "validate" && !draft.trim()) || vaultLoading || (mode !== "validate" && agent.loading) || !vault?.agentAvailable;
  const offline = !vaultLoading && !vault?.agentAvailable;
  // 手记在没连上 AI 时开头就说清楚并给一条路，不问「想从哪里开始？」，输入框也不请人打字；默认外观照 main 的来。
  const offlineReadOnly = appearance === "book" && offline;
  const offlineHero = offlineReadOnly && !attachedContext && mode !== "validate" && !outputTarget;
  const quotePlaceholder = agentIntent === "fix" ? t("哪里不对？按你的话说就行") : t("问问这里，比如：它是怎么得出的？");
  const promptInput = mode === "validate" ? <span>{t("运行标签、链接与结构检查")}</span> : <TextArea voice={false} ref={textareaRef} id={`context-prompt-${context.pageId || context.scope}`} name="context-prompt" autoComplete="off" readOnly={offlineReadOnly} value={draft} onChange={(event) => { setDraft(event.target.value); if (error) setError(""); }} onKeyDown={submitAgentFormOnEnter} placeholder={quote ? quotePlaceholder : attachedContext ? composePlaceholder || t("我已经带上了这页的上下文，说说你想聊、补充或整理什么") : offlineReadOnly ? t("连上 AI 助手后，就能在这里说话") : t("想从哪里开始？")} rows={1} />;
  const sendButton = <button type="submit" className="context-agent-send" disabled={submitDisabled} aria-label={submitting ? t("正在开始") : t(collaborationModes[mode].action)} title={submitting ? t("正在开始…") : t(collaborationModes[mode].action)}><Icon name="up" size={16} /></button>;

  return <>
    <div className="context-agent-layer">
      <aside className={`context-agent-panel${embedded ? " is-embedded" : ""}`} data-run-id={runId} role="complementary" aria-labelledby="context-agent-title">
        <header className="context-agent-header">
          <div className="context-agent-title">
            {historyList ? <button type="button" className="context-agent-icon-button" aria-label={t("返回对话")} onClick={leaveHistory}><Icon name="back" size={17} /></button> : <span className="context-agent-spark"><Icon name="spark" size={14} /></span>}
            <div className="context-agent-title-copy">
              <h2 id="context-agent-title">{companionName ?? panelTitle}</h2>
              {companionName ? <small className="context-agent-looking">{t("正在看：${title}", { title: lookingAt })}</small> : activeQuote && !historyList ? <small className="context-agent-crumb">{activeQuote.crumb}</small> : null}
            </div>
          </div>
          <div className="context-agent-header-actions">
            {(runId || view === "compose") && <button type="button" className="context-agent-icon-button" aria-label={t("聊过的事，${count} 个话题", { count: threads.length })} title={t("聊过的事")} onClick={() => showHistory(runId)}><Icon name="history" size={17} /></button>}
            {!runId && view === "history" && <button type="button" className="context-agent-icon-button" aria-label={t("开始新话题")} title={t("开始新话题")} onClick={startNewQuestion}><Icon name="plus" size={18} /></button>}
            {!embedded && <button type="button" className="context-agent-icon-button" title={t("收起对话 · Esc")} aria-label={t("关闭对话窗口")} onClick={closeDock}><Icon name="close" size={17} /></button>}
          </div>
        </header>
        {activeQuote && !historyList ? <QuoteBox quote={activeQuote} focusKey={quoteFocus} onFocusChange={changeQuoteFocus} /> : null}
        {topicRestore === "loading" ? <Loading label={tr("正在找回这个话题的聊天记录")} /> : topicRestore === "error" ? <p role="alert">{error ? tr(error) : ""}{tr("。请关闭后重新打开这个话题。")}</p> : runId ? <ContextualRunPanel agent={agent} runId={runId} revision={revision} runList={runList || []} onRunId={setRunId} onNew={startNewQuestion} onClose={closeDock} replyPlaceholder={composePlaceholder} topicTitle={conversationTitle} paged={paged} lined={embedded} quote={activeQuote} intent={agentIntent} onIntentChange={setAgentIntent} quoteFocus={quoteFocus} /> : view === "history" ? <AgentHistory threads={threads} loading={runsLoading} error={runsError} knowledgeBaseName={vault?.name ? demoLibraryLabel(vault.knowledgeBaseId, locale, vault.name) : undefined} onOpen={openRun} onNew={startNewQuestion} onDelete={deleteConversation} /> : <form className="context-agent-compose" onSubmit={submit}>
          <div className={`context-agent-compose-body${draft ? " has-draft" : ""}`}>
            {outputTarget?.kind === "letter-version" && <div className="context-output-target"><Icon name="library" size={15} /><div><b>{tr("将保留为「${label}」", { label: outputTarget.label })}</b><span>{tr("完成后会成为这封回信的最新版本，原始回信仍可随时切换查看。")}</span></div></div>}
            {(outputTarget?.kind === "journey-report" || outputTarget?.kind === "photo-memory") && <div className="context-output-target is-journey"><Icon name="receipt" size={15} /><div><b>{tr("只更新「${label}」", { label: outputTarget.label })}</b><span>{tr("会查阅已有 Wiki 帮你理解线索，但这段对话不会构建或修改 Wiki。")}</span></div></div>}
            {attachedContext && <><div className="agent-topic-strip"><span title={attachedContext.title}>{attachedContext.title}</span><button type="button" className="agent-wiki-build-button is-few" aria-disabled="true" title={tr("再聊几轮，我就能把它整理成理解")}>{tr("构建 Wiki")}</button></div><div className="agent-topic-opener"><b>{attachedContext.title}</b><p>{tr("不用急着给答案，想到哪说到哪。")}</p></div></>}
            {quote ? <div className="agent-quote-opener">
              {agentIntent === "fix" ? <><b>{tr("哪里不对？")}</b><p>{tr("按你的话说就行。我会改写成一句话给你确认，不会直接改。")}</p></> : <><b>{tr("想聊这里的哪一点？")}</b><p>{tr("点下面的问题，或者直接说你的想法。")}</p></>}
            </div> : null}
            {!attachedContext && !quote && mode !== "validate" && !outputTarget && <div className="agent-new-topic">
              <span className="context-agent-spark"><Icon name="spark" size={20} /></span>
              {offlineHero ? <><h3>{t("还没连上 AI 助手")}</h3><button type="button" onClick={() => window.dispatchEvent(new CustomEvent("open-preferences", { detail: "ai" }))}>{t("去配置")}</button></> : <><h3>{tr("想从哪里开始？")}</h3><p>{tr("说说你现在最想说的，不用组织语言。也可以从我留意到的话题接着聊。")}</p></>}
            </div>}
            {mode === "validate" ? <div className="context-validate-summary"><span className="context-agent-empty-glyph"><Icon name="check" size={20} /></span><b>{tr("检查当前知识库")}</b><p>{tr("运行既有标签、链接与结构检查，不生成新的知识内容。")}</p></div> : null}
          </div>
          <div className="context-agent-composer">
            {quote ? <div className="agent-follow-up-chips agent-quote-chips" aria-label={tr("想聊哪一点")}>
              {quoteChips(quote, quoteFocus, agentIntent).map((chip) => <button key={chip} type="button" disabled={submitting || (agentIntent === "chat" && !!draft.trim()) || !vault?.agentAvailable} onClick={() => void sendQuoteChip(chip)}>{chip}</button>)}
            </div> : null}
            <div className={`text-field-shell context-composer-shell agent-composer-stacked${mode === "validate" ? " validate" : ""}`}>
              {embedded ? <div className="agent-composer-line">{promptInput}{sendButton}</div> : promptInput}
              <div className="agent-composer-toolbar"><div className="agent-composer-toolbar-left">{mode !== "validate" && (quote ? <QuoteIntentPicker intent={agentIntent} onChange={setAgentIntent} /> : <ModePicker mode={conversationMode} onChange={setConversationMode} />)}</div><div className="agent-composer-toolbar-right">{mode !== "validate" && <AppearanceAgentComposerSettings id={`context-ai-${context.pageId || context.scope}`} agent={agent} label={modelChipLabel(agent)} />}{mode !== "validate" && <VoiceInputForTextArea textareaRef={textareaRef} />}{embedded ? null : sendButton}</div></div>
            </div>
            {quote ? <p className="context-agent-boundary">{agentIntent === "fix" ? t("Agent 只会提出改法，你点「采纳」才会改写页面。") : t("对话只在你的空间里，不会改动任何内容。")}</p> : (mode !== "auto" || outputTarget?.kind === "photo-memory" || outputTarget?.kind === "journey-report") && <p className="context-agent-boundary">{outputTarget?.kind === "photo-memory" ? t("只保存对话或故事草稿；回到讲故事后收进理解") : outputTarget?.kind === "journey-report" ? t("Wiki 仅检索；本轮只更新消费旅程报告") : t(collaborationModes[mode].boundary)}</p>}
            {error && <p className="context-agent-error" role="alert">{tr(error)}</p>}
            {offline && !offlineHero && <p className="context-agent-offline">{t("暂时无法开始对话；请在偏好设置中连接 AI 助手。")}</p>}
          </div>
        </form>}
      </aside>
    </div>
  </>;
}

function AgentHistory({ threads, loading, error, knowledgeBaseName, onOpen, onNew, onDelete }: { threads: AgentThread[]; loading: boolean; error?: string; knowledgeBaseName?: string; onOpen: (id: string) => void; onNew: () => void; onDelete: (thread: AgentThread) => Promise<void> }) {
  const { t } = useI18n();
  const [appearance] = useAppearance();
  const [deleteTarget, setDeleteTarget] = useState<AgentThread>();
  return <section className="context-agent-history">
    <p className="context-history-scope">{knowledgeBaseName ? t("这些对话只留在「${name}」。", { name: knowledgeBaseName }) : appearance === "book" ? t("这里只显示当前笔记本里的对话。") : t("这里只显示当前个人空间里的对话。")}</p>
    {loading ? <Loading label={t("正在整理对话历史")} /> : error ? <div className="context-history-empty"><b>{t("暂时无法读取对话历史")}</b><p>{tr(error)}</p></div> : threads.length ? <div className="context-history-list">{threads.map((thread) => {
      const answer = runFinalAnswer(thread.latest);
      const title = tr(runDisplayPrompt(thread.runs[0]!));
      const active = thread.runs.some((run) => !isTerminalRunStatus(run.status));
      return <article className="context-history-item" key={thread.id}>
        <button type="button" className="context-history-open" onClick={() => onOpen(thread.latest.id)}>
          <span className="context-history-meta"><RunStatus status={thread.latest.status} /><time>{new Date(thread.latest.createdAt).toLocaleString(uiDateLocale(), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</time></span>
          <b>{title}</b>
          <p>{plainPreview(answer, thread.latest.error || (thread.latest.status === "completed" ? tr("已完成，打开查看回答") : tr("任务仍在进行")))}</p>
          <small>{thread.latest.outputTarget?.kind === "letter-version" ? thread.latest.outputTarget.label : t(collaborationModes[thread.latest.mode].short)}{thread.runs.length > 1 ? t(" · ${count} 轮对话", { count: thread.runs.length }) : ""}</small>
        </button>
        <button type="button" className="context-history-delete" onClick={() => setDeleteTarget(thread)} disabled={active} aria-label={active ? tr("“${title}”仍在进行，结束后可删除", { "title": title }) : tr("删除对话“${title}”", { "title": title })} title={active ? tr("结束对话后才能删除") : tr("删除对话")}><Icon name="trash" size={15} /></button>
      </article>;
    })}</div> : <div className="context-history-empty"><b>{t("我们还没有聊过")}</b><p>{t("从现在真正想说的事开始，这段对话会留在这里。")}</p><button type="button" onClick={onNew}>{t("开始聊聊")}</button></div>}
    {deleteTarget ? <ConfirmDeleteDialog title={tr("删除这段对话？")} description={tr("这会删除这段对话在当前知识库里的全部轮次。")} itemName={tr(runDisplayPrompt(deleteTarget.runs[0]!))} impact={tr("共 ${deleteTarget.runs.length} 轮对话将从本机永久删除。已经写入生活记录或已有理解的内容会保留，此操作不能撤销。", { "deleteTarget.runs.length": deleteTarget.runs.length })} confirmLabel={tr("删除对话")} onClose={() => setDeleteTarget(undefined)} onConfirm={() => onDelete(deleteTarget)} /> : null}
  </section>;
}

/** 对话装进页面给的分栏容器；页面没给（浮层面板、单独的窗口）时原样渲染，不添节点。 */
function ThreadColumns({ paged, children }: { paged?: PagedThread; children: ReactNode }) {
  const [root, cols] = paged?.columns ?? [];
  return root && cols ? <div className="pgs tk" ref={root}><div className="cols" ref={cols}>{children}</div></div> : <>{children}</>;
}

export function ContextualRunPanel({ agent, runId, revision, runList, onRunId, onNew, onClose, topicTitle, replyPlaceholder, paged, lined, quote, intent, onIntentChange, quoteFocus }: {
  topicTitle?: string; replyPlaceholder?: string; agent: AgentSettingsController; runId: string; revision: number; runList: WikiRun[]; onRunId: (id: string) => void; onNew: () => void; onClose: () => void;
  /** 对话分栏翻页，翻页由页面自己管。 */
  paged?: PagedThread;
  /** 写话的一行坐在横线上，「发出去」在横线右端；模式、模型、麦克风挪到横线下面。 */
  lined?: boolean;
  /** 这段对话带着的一块内容；有它时才能换一句聚焦、在聊与纠正之间切换。 */
  quote?: AgentQuote;
  intent?: AgentIntent;
  onIntentChange?: (intent: AgentIntent) => void;
  quoteFocus?: string;
}) {
  const [actionRevision, setActionRevision] = useState(0);
  const { data: run, loading, error } = useApi<WikiRun>(`/api/runs/${runId}`, revision + actionRevision);
  const [reply, setReply] = useState("");
  useUpdateGuard(() => !reply.trim());
  const [sending, setSending] = useState(false);
  const [finishingJourney, setFinishingJourney] = useState(false);
  const [continuingAfterWrapUp, setContinuingAfterWrapUp] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [actionError, setActionError] = useState("");
  const [conversationMode, setConversationMode] = useState<ConversationMode>("auto");
  const buildingRef = useRef(false);
  const [startingBuild, setStartingBuild] = useState(false);
  const [submittedBuild, setSubmittedBuild] = useState<WikiRun>();
  const [buildNotice, setBuildNotice] = useState("");
  const buildDialogRef = useRef<HTMLDialogElement>(null);
  const buildWindow = useRememberedWindow(`agent-build:${runId}`);
  useDismissLayer(buildWindow.open, buildWindow.hide, { priority: 2, element: buildDialogRef, outside: true });
  useEffect(() => { if (buildWindow.open) { if (!buildDialogRef.current?.open) buildDialogRef.current?.show(); } else buildDialogRef.current?.close(); }, [buildWindow.open]);
  const statusRef = useRef<HTMLDivElement>(null);
  const followStreamRef = useRef(true);
  const [showLatest, setShowLatest] = useState(false);
  const stream = useAgentStream(runId, run?.id === runId && !isTerminalRunStatus(run.status));
  const replyTextareaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (loading || run?.id !== runId) return;
    followStreamRef.current = true;
    setShowLatest(false);
    const frame = window.requestAnimationFrame(() => {
      statusRef.current?.focus({ preventScroll: true });
      statusRef.current?.scrollTo({ top: statusRef.current.scrollHeight });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [runId, run?.id, loading]);
  useLayoutEffect(() => resizeComposerTextarea(replyTextareaRef.current), [reply]);
  useLayoutEffect(() => {
    const body = statusRef.current;
    if (body && followStreamRef.current) body.scrollTop = body.scrollHeight;
  }, [stream.draft?.text, run?.status, run?.events.length]);
  useEffect(() => { setStopping(false); setFinishingJourney(false); setContinuingAfterWrapUp(false); }, [runId]);
  const replyTopicRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (run?.id !== runId) return;
    if (run.contextTopicId && replyTopicRef.current === run.contextTopicId) return;
    replyTopicRef.current = run.contextTopicId;
    setConversationMode(run.contextTopicId ? "auto" : run.chatOnly ? "chat" : run.mode === "write" ? "write" : run.mode === "read" ? "read" : "auto");
  }, [runId, run?.id]);
  useEffect(() => { if (run && isTerminalRunStatus(run.status)) setStopping(false); }, [run?.status]);
  const submittedResult = runList.find((candidate) => candidate.id === submittedBuild?.id) ?? submittedBuild;
  useEffect(() => {
    if (!submittedResult || !isTerminalRunStatus(submittedResult.status)) return;
    const detail = submittedResult.error || tr("请查看任务详情");
    setBuildNotice(submittedResult.status === "completed" ? tr("对话已收入 Wiki") : tr("构建未完成：${reason}", { reason: detail }));
  }, [submittedResult?.id, submittedResult?.status]);
  if (loading && run?.id !== runId) return <Loading label={tr("正在接入知识上下文")} />;
  if (run?.id !== runId && !error) return <Loading label={tr("正在接入知识上下文")} />;
  if (error || !run) return <div className="context-run-error"><p>{error ? tr(error) : tr("这次对话没有找到。")}</p><button onClick={() => onRunId("")}>{tr("返回对话历史")}</button></div>;
  const activeRun = run;
  const active = ["preparing", "running", "waiting-approval", "validating"].includes(activeRun.status);
  const hasFailed = activeRun.status === "failed" || activeRun.status === "interrupted";
  const isJourneyConversation = activeRun.outputTarget?.kind === "journey-report" || activeRun.sourceContext?.flow === "dialogue";
  const isPhotoConversation = activeRun.outputTarget?.kind === "photo-memory";
  const isRevisionConversation = activeRun.outputTarget?.kind === "page-revision";
  const legacyJourneyConversation = isJourneyConversation && activeRun.outputTarget?.kind !== "journey-report" && !isPhotoConversation;
  const journeyWrappedUp = isJourneyWrapUpRun(activeRun);
  const activeQuote = quote ?? activeRun.contextQuote;
  const activeIntent = intent || "chat";
  const draft = stream.draft;
  const visibleDraft = draft ? visibleAgentAnswer(draft.text, activeRun.outputTarget) : "";
  const storedThreadRuns = activeRun.runtimeSessionId ? runList.filter((candidate) => candidate.runtimeSessionId === activeRun.runtimeSessionId && candidate.runtimeId === activeRun.runtimeId) : [];
  const threadRuns = [...storedThreadRuns.filter((candidate) => candidate.id !== activeRun.id), activeRun]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const threadIds = new Set(threadRuns.map((item) => item.id));
  const builds = (submittedResult && !runList.some((item) => item.id === submittedResult.id)
    ? [submittedResult, ...runList] : runList)
    .filter((item) => item.conversationBuildRunIds?.some((id) => threadIds.has(id)));
  const buildInProgress = startingBuild || builds.some((item) => !isTerminalRunStatus(item.status));
  const coveredTurns = new Set(builds.filter((item) => item.status === "completed" || !isTerminalRunStatus(item.status))
    .flatMap((item) => item.conversationBuildRunIds ?? []));
  const showBuildDone = threadRuns.every((item) => coveredTurns.has(item.id));
  const buildTooltip = buildInProgress ? tr("后台构建中…可以继续聊别的") : showBuildDone ? tr("对话已收入 Wiki") : tr("将对话收入 Wiki");


  async function approve(requestId: string | number, decision: AgentApprovalDecision) {
    setActionError("");
    try {
      await api(`/api/runs/${activeRun.id}/approval`, { method: "POST", body: JSON.stringify({ requestId, decision }) });
    } catch (reason: any) {
      setActionError(reason.message);
    }
  }

  async function interrupt() {
    if (!active || activeRun.status === "validating" || stopping) return;
    setStopping(true);
    setActionError("");
    try {
      await api(`/api/runs/${activeRun.id}/interrupt`, { method: "POST" });
      setActionRevision((value) => value + 1);
    } catch (reason: any) {
      setStopping(false);
      setActionError(reason.message);
    }
  }

  async function sendFollowUp(requestText: string, displayPrompt = requestText, clearDraft = true) {
    if (!requestText.trim() || sending || stopping || (!active && (agent.loading || agent.saving)) || activeRun.status === "validating") return;
    if (active && legacyJourneyConversation) {
      setActionError(tr("这段旧对话仍在按原流程运行；等本轮结束后再继续，下一轮就会切换为只更新消费旅程报告。"));
      return;
    }
    setSending(true);
    setActionError("");
    try {
      if (active) {
        await api(`/api/runs/${activeRun.id}/steer`, { method: "POST", body: JSON.stringify({ prompt: requestText }) });
      } else {
        continuationModelSelection(activeRun, agent);
        const selection = continuationModelSelection(activeRun, await agent.save());
        const legacyJourneyTarget = activeRun.sourceContext?.flow === "dialogue" && activeRun.outputTarget?.kind !== "journey-report" && !isPhotoConversation
          ? { kind: "journey-report" as const, importId: activeRun.sourceContext.importId, storedPath: activeRun.sourceContext.storedPath, label: tr("消费旅程报告") }
          : undefined;
        const next = await api<WikiRun>("/api/runs", { method: "POST", body: JSON.stringify({
          mode: legacyJourneyTarget ? "read" : conversationMode === "chat" ? "read" : conversationMode,
          chatOnly: !legacyJourneyTarget && conversationMode === "chat",
          prompt: requestText,
          displayPrompt,
          ...selection,
          title: legacyJourneyTarget ? tr("继续丰富消费旅程") : tr(`继续${collaborationModes[activeRun.mode].short}`),
          sessionId: activeRun.runtimeSessionId,
          contextTopicId: activeRun.contextTopicId,
          knowledgeBaseId: activeRun.knowledgeBaseId,
          outputTarget: legacyJourneyTarget,
          sourceContext: legacyJourneyTarget ? { ...activeRun.sourceContext, operation: "enrich" } : undefined,
        }) });
        onRunId(next.id);
      }
      if (clearDraft) setReply(current => current === requestText || current === displayPrompt ? "" : current);
    } catch (reason: any) {
      setActionError(reason.message);
    } finally {
      setSending(false);
    }
  }

  async function followUp(event: React.FormEvent) {
    event.preventDefault();
    if (activeQuote) {
      const text = reply.trim();
      if (!text) return;
      await sendFollowUp(`${quoteFollowUpPrefix(activeQuote, quoteFocus, activeIntent)}\n\n${text}`, text);
      return;
    }
    await sendFollowUp(reply);
  }

  async function finishJourney() {
    if (active || isPhotoConversation || finishingJourney) return;
    setFinishingJourney(true);
    await sendFollowUp(JOURNEY_WRAP_UP_PROMPT, JOURNEY_WRAP_UP_DISPLAY_PROMPT);
    setFinishingJourney(false);
  }

  async function startBackgroundBuild() {
    if (buildInProgress || buildingRef.current || active) return;
    buildingRef.current = true;
    setStartingBuild(true);
    buildWindow.hide();
    setActionError("");
    setBuildNotice("");
    try {
      const build = await api<WikiRun>(`/api/runs/${activeRun.id}/build-conversation`, { method: "POST" });
      setSubmittedBuild(build);
      setBuildNotice(tr("已在后台开始整理，你可以继续聊天"));
    } catch (reason: any) {
      setActionError(tr("无法开始构建：${reason.message}", { "reason.message": reason.message }));
    } finally {
      buildingRef.current = false;
      setStartingBuild(false);
    }
  }

  const replyInput = <TextArea voice={false} ref={replyTextareaRef} id={`context-run-reply-${run.id}`} name="context-run-reply" autoComplete="off" value={reply} onChange={(event) => setReply(event.target.value)} onKeyDown={submitAgentFormOnEnter} placeholder={activeRun.status === "validating" ? tr("检查完成后即可继续聊聊…") : active && legacyJourneyConversation ? tr("本轮结束后即可按新流程继续…") : active ? tr("补充说明，按 Enter 发送…") : isJourneyConversation ? tr("补充人物、动机、当时的感受，或告诉我哪里需要修正…") : activeQuote ? (activeIntent === "fix" ? tr("哪里不对？按你的话说就行") : tr("接着问这里，或者说说你的想法…")) : replyPlaceholder || tr("接着说，或者提出新的要求")} rows={1} disabled={active && legacyJourneyConversation} />;
  const replyAction = active ? <button type="button" className="context-agent-send is-stop" onClick={interrupt} disabled={stopping || activeRun.status === "validating"} aria-label={stopping ? tr("正在停止") : tr("停止任务")} title={stopping ? tr("正在停止…") : activeRun.status === "validating" ? tr("正在检查，暂时无法停止") : tr("停止任务")} aria-busy={stopping}><Icon name="stop" size={16} /></button>
    : <button type="submit" className="context-agent-send" disabled={sending || agent.loading || agent.saving || !reply.trim()} aria-label={sending ? tr("正在发送") : tr("继续聊聊")} title={sending ? tr("正在发送…") : tr("继续聊聊")}><Icon name="up" size={16} /></button>;

  const topicStrip = activeRun.mode !== "validate" && !isJourneyConversation && !isRevisionConversation && <div className="agent-topic-strip"><span title={topicTitle || activeRun.title}>{topicTitle || tr("自由聊聊")}</span>{!isJourneyConversation && <button type="button" className={`agent-wiki-build-button${buildInProgress ? " is-building" : showBuildDone ? " is-done" : " is-ready"}`} aria-disabled={buildInProgress || (active && !showBuildDone)} aria-label={tr("将对话收入 Wiki")} onClick={() => { if (showBuildDone) { const completed = builds.find(item => item.status === "completed"); if (completed) onRunId(completed.id); } else if (!buildInProgress && !active) buildWindow.show(); }}><svg className="agent-wiki-build-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></svg><span className="agent-build-label">{buildInProgress ? tr("构建中…") : showBuildDone ? tr("已整理") : tr("构建 Wiki")}</span><span className="agent-wiki-build-spinner" aria-hidden="true" /><Icon name="check" size={16} /><span className={`agent-wiki-build-dot${threadRuns.length === 3 && !active ? " is-highlighted" : ""}`} aria-hidden="true" /><span className="agent-wiki-build-tooltip" role="tooltip">{buildTooltip}</span></button>}</div>;
  return <div className="context-run" data-active={active}>
    {paged ? null : topicStrip}
    <div ref={statusRef} tabIndex={-1} className="context-run-body" onScroll={(event) => { const body = event.currentTarget; followStreamRef.current = body.scrollHeight - body.scrollTop - body.clientHeight < 80; setShowLatest(!followStreamRef.current); }}>
      <ThreadColumns paged={paged}>
      {activeRun.outputTarget?.kind === "letter-version" && <div className={`context-run-artifact ${activeRun.status === "completed" ? "saved" : "pending"}`}><Icon name={activeRun.status === "completed" ? "library" : "spark"} size={15} /><div><b>{activeRun.status === "completed" ? tr("已保留为「${activeRun.outputTarget.label}」", { "activeRun.outputTarget.label": activeRun.outputTarget.label }) : tr("完成后将保留为「${activeRun.outputTarget.label}」", { "activeRun.outputTarget.label": activeRun.outputTarget.label })}</b><span>{activeRun.status === "completed" ? tr("关闭窗口后，回信页会默认显示这个最新版本。") : tr("原始回信不会被覆盖，完成后可在回信页切换版本。")}</span></div></div>}
      {isPhotoConversation && <div className="context-run-artifact pending"><Icon name="image" size={15} /><div><b>{tr("讲述只保存为照片记忆草稿")}</b><span>{tr("关闭抽屉回到“讲故事”，核对后点击“收进理解”。")}</span></div></div>}
      {legacyJourneyConversation && <div className="context-run-artifact journey pending"><Icon name="receipt" size={15} /><div><b>{tr("继续聊聊会先丰富消费旅程报告")}</b><span>{tr("这是一段旧对话。下一段讲述开始只查阅 Wiki、更新报告；需要构建时再由你明确选择。")}</span></div></div>}
      <div className="context-thread" aria-label={tr("对话内容")}>{threadRuns.map((threadRun) => {
      const finalAnswer = runFinalAnswer(threadRun);
      const answer = finalAnswer || (threadRun.status === "interrupted" ? visibleAgentAnswer(threadRun.liveDraft?.text || (threadRun.id === activeRun.id ? draft?.text : "") || "", threadRun.outputTarget) : undefined);
      const isCurrent = threadRun.id === activeRun.id;
      const inProgress = isCurrent && active;
      const edits = inProgress ? undefined : revisionEditsOf(threadRun);
      const commentary = runCommentary(threadRun, finalAnswer);
      const progress = inProgress ? runActivity(threadRun, { replying: !!visibleDraft, final: !!answer || stream.final, stopping }) : undefined;
      const notes = commentary.length > 0 && <div className="context-run-commentary">{commentary.map(({ id, text }) => <div key={id}><AgentMarkdown text={text} /></div>)}</div>;
      return <section className="context-thread-turn" key={threadRun.id}>
        <div className={`context-user-message${threadRun.status === "failed" ? " is-failed" : ""}`}><p>{tr(runDisplayPrompt(threadRun))}</p></div>

        {notes && (inProgress ? notes : <details className="context-run-process">
          <summary><Icon name="down" size={14} />{tr("运行过程")}</summary>
          {notes}
        </details>)}
        {answer ? <AgentAnswer answer={answer} run={threadRun} revision={revision} inlineEvidence actions={<>
          <button type="button" onClick={() => { void navigator.clipboard.writeText(answer).catch(() => setActionError(tr("无法复制回答"))); }}>{tr("复制")}</button>
          {isCurrent && !active && !isJourneyConversation && !edits && <button type="button" disabled={sending} onClick={() => void sendFollowUp(threadRun.prompt, runDisplayPrompt(threadRun), false)}>{tr("重新生成")}</button>}
          <time>{new Date(threadRun.createdAt).toLocaleString(uiDateLocale(), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</time>
        </>} /> : inProgress ? visibleDraft && <AgentAnswer answer={visibleDraft} run={threadRun} revision={revision} inlineEvidence streaming />
          : threadRun.status === "interrupted" ? null : edits ? null : <div className="context-run-missing"><b>{threadRun.error ? tr("这次没有顺利完成") : tr("这轮没有留下可读回答")}</b><p>{threadRun.error ? tr(threadRun.error) : tr("可以在下方继续聊，或者把范围说得更具体一些。")}</p></div>}
        {edits ? <RevisionCard run={threadRun} edits={edits} runs={runList} onRework={isCurrent ? () => { setReply(tr("再调整一下：")); replyTextareaRef.current?.focus(); } : undefined} onChanged={() => { setActionRevision((value) => value + 1); if (isCurrent) setReply(""); }} onError={setActionError} /> : null}
        {progress && <>
          <div className="context-run-progress" role="status">
            <span className={threadRun.status === "waiting-approval" ? "" : "context-run-progress-icon"}><Icon name={progress.icon} size={16} /></span>
            <span>{tr(progress.label)}</span>
          </div>
          {!!progress.records?.length && <div className="agent-reading-records">{progress.records.map(record => <span key={record}>{record}</span>)}</div>}
        </>}
        {isCurrent && hasFailed && !isJourneyConversation && <div className="agent-turn-recovery">
          {activeRun.status === "interrupted" && <span>{tr("已停止")}</span>}
          <button type="button" disabled={sending} onClick={() => void (activeRun.status === "interrupted"
            ? sendFollowUp(tr("请继续完成刚才的回答。"), tr("继续生成"), false)
            : sendFollowUp(activeRun.prompt, runDisplayPrompt(activeRun), false))}>{tr(activeRun.status === "interrupted" ? "继续生成" : "重试")}</button>
          {activeRun.status === "interrupted"
            ? <button type="button" disabled={sending} onClick={() => void sendFollowUp(activeRun.prompt, runDisplayPrompt(activeRun), false)}>{tr("重新回答")}</button>
            : <button type="button" disabled={!!reply.trim() || sending} onClick={() => { setReply(runDisplayPrompt(activeRun)); replyTextareaRef.current?.focus(); }}>{tr("编辑后再发")}</button>}
        </div>}
      </section>;
      })}</div>
      {activeRun.approvals.map((approval) => <section className="context-approval-box" key={String(approval.requestId)} aria-live="polite"><span>{tr("需要你确认")}</span><h3>{tr(approval.title)}</h3><p>{approval.detail || String(approval.params?.reason || approval.params?.command || approval.method || approval.operation)}</p><small>{tr("允许只对这一次请求生效；拒绝后会保留现状。")}</small><div><button type="button" onClick={() => approve(approval.requestId, "deny")}>{tr("先不要")}</button><button type="button" className="primary-action" onClick={() => approve(approval.requestId, "allow-once")}>{tr("允许一次")}</button></div></section>)}
      {actionError && <p className="context-agent-error" role="alert">{tr(actionError)}</p>}
      {hasFailed && isJourneyConversation && <button type="button" className="context-retry-run" onClick={onNew}>{tr("带着新问题重新开始")}</button>}
      </ThreadColumns>
      {paged?.below}
      {paged ? topicStrip : null}
    </div>
    {!active && !hasFailed && !isJourneyConversation && activeRun.contextTopicId && runFinalAnswer(activeRun) && <div className="agent-follow-up-chips" aria-label={tr("继续聊聊")}>
      {["从最近一次说起", "我想再补一个细节"].map(prompt => <button key={prompt} type="button" disabled={sending || !!reply.trim()} onClick={() => { setReply(tr(prompt)); replyTextareaRef.current?.focus(); }}>{tr(prompt)}</button>)}
    </div>}
    {activeQuote && !active && !hasFailed && !isJourneyConversation && !journeyWrappedUp ? <div className="agent-follow-up-chips agent-quote-chips" aria-label={tr("接着聊这里")}>
      {quoteChips(activeQuote, quoteFocus, activeIntent).map((chip) => <button key={chip} type="button" disabled={sending || (activeIntent === "chat" && !!reply.trim())} onClick={() => {
        if (activeIntent === "fix") { setReply(chip); replyTextareaRef.current?.focus(); return; }
        void sendFollowUp(`${quoteFollowUpPrefix(activeQuote, quoteFocus, activeIntent)}\n\n${chip}`, chip);
      }}>{chip}</button>)}
    </div> : null}
    {showLatest && <button type="button" className="agent-to-latest" onClick={() => { const body = statusRef.current; if (body) body.scrollTop = body.scrollHeight; followStreamRef.current = true; setShowLatest(false); }}>{tr("回到最新")}</button>}
    {buildNotice && <div className="agent-build-toast" role="status"><span>{buildNotice}</span>{submittedResult && isTerminalRunStatus(submittedResult.status) && <button type="button" onClick={() => onRunId(submittedResult.id)}>{tr("查看改动")}</button>}<button type="button" aria-label={tr("关闭通知")} onClick={() => setBuildNotice("")}><Icon name="close" size={13} /></button></div>}
    {activeRun.mode !== "validate" && journeyWrappedUp && !active && !continuingAfterWrapUp ? <section className="context-journey-complete" aria-live="polite">
      <div><Icon name="check" size={16} /><span><b>{tr("这段旅程已经整理好了")}</b><small>{tr("你说过的内容已留在报告里，没有说清的地方会保持未知。")}</small></span></div>
      <footer><button type="button" onClick={() => setContinuingAfterWrapUp(true)}>{tr("我还想补一句")}</button><button type="button" className="primary" onClick={onClose}>{tr("关闭对话")}</button></footer>
    </section> : activeRun.mode !== "validate" && <form className={`context-run-reply${isJourneyConversation ? " is-journey" : ""}`} onSubmit={followUp}>
      {isJourneyConversation ? <header className="context-journey-reply-heading"><span><b>{isPhotoConversation ? tr("继续聊聊，丰富这段记忆") : tr("继续聊聊，丰富旅程")}</b><small>{tr("你的下一段讲述只会更新报告，不会构建 Wiki。")}</small></span>{!isPhotoConversation && !active ? <button type="button" disabled={sending || finishingJourney} onClick={() => void finishJourney()}>{finishingJourney ? tr("正在整理…") : tr("这段先聊到这里")}</button> : null}</header> : null}
      <label className="sr-only" htmlFor={`context-run-reply-${run.id}`}>{active ? tr("再补充一句") : tr("沿着这件事继续聊")}</label>
      <div className="text-field-shell context-composer-shell agent-composer-stacked">
        {lined ? <div className="agent-composer-line">{replyInput}{replyAction}</div> : replyInput}
        <div className="agent-composer-toolbar"><div className="agent-composer-toolbar-left">{!isJourneyConversation && (activeQuote ? <QuoteIntentPicker intent={activeIntent} onChange={(next) => onIntentChange?.(next)} /> : <ModePicker mode={conversationMode} onChange={setConversationMode} />)}</div><div className="agent-composer-toolbar-right"><AppearanceAgentComposerSettings id={`context-reply-ai-${run.id}`} agent={agent} runtimeId={activeRun.runtimeId} label={modelChipLabel(agent)} />{!(active && legacyJourneyConversation) && <VoiceInputForTextArea textareaRef={replyTextareaRef} />}{lined ? null : replyAction}</div></div>
      </div>
      {activeQuote && !isJourneyConversation ? <p className="context-agent-boundary">{activeIntent === "fix" ? tr("Agent 只会提出改法，你点「采纳」才会改写页面。") : tr("对话只在你的空间里，不会改动任何内容。")}</p> : null}
    </form>}
    {buildWindow.open && <button type="button" className="agent-build-scrim" aria-label={tr("关闭弹窗")} tabIndex={-1} onClick={buildWindow.hide} />}
    <dialog ref={buildDialogRef} className="agent-build-dialog" aria-labelledby="agent-build-dialog-title" onCancel={event => { event.preventDefault(); buildWindow.hide(); }}><div className="agent-build-dialog-heading"><Icon name="library" size={20} /><button type="button" aria-label={tr("关闭弹窗")} onClick={() => buildWindow.hide()}><Icon name="close" size={17} /></button></div><h2 id="agent-build-dialog-title">{tr("将对话收入 Wiki")}</h2><p>{tr("将这段对话中你亲自讲述的内容收入 Wiki，并更新有充分依据的页面。Agent 的建议不会当作你的经历写入。")}</p><div className="agent-build-dialog-scope"><b>{tr("本次整理范围")}</b><span>{tr("当前对话 ·") + " "}{threadRuns.length} {tr("轮")}</span><span>{tr("知识库 ·") + " "}{activeRun.knowledgeBaseId}</span></div><footer><button type="button" onClick={() => buildWindow.hide()}>{tr("继续聊天")}</button><button type="button" className="primary-action" onClick={() => void startBackgroundBuild()}>{tr("开始后台构建")}</button></footer></dialog>
  </div>;
}

function RunStatus({ status }: { status: WikiRun["status"] }) {
  const labels: Record<WikiRun["status"], string> = {
    preparing: tr("准备中"), running: tr("运行中"), "waiting-approval": tr("等待确认"), validating: tr("正在验证"), completed: tr("已完成"), failed: tr("失败"), interrupted: tr("已停止"),
  };
  return <span className={`run-status ${status}`}><i />{labels[status]}</span>;
}
