import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { isTerminalRunStatus, type SourceImportBatch, type TodayView, type WikiPageSummary } from "@the-way-here/shared";
import { BookPage } from "../../shared/book/BookPage";
import { Icon } from "../../shared/ui";
import { useBookTurn } from "../../shared/book/turn";
import { pageHref } from "../../shared/routing";
import { useApi } from "../../shared/use-api";
import { tr, uiDateLocale, useDemoLabels, useI18n } from "../../shared/i18n";
import { PageAgentContext } from "../desktop/InspectorContext";
import { openDesktopWindow } from "../desktop/bridge";
import { openContextAgent } from "../collaboration/model";
import { api } from "../../api";
import { CaptureFolderDialog, CaptureHistoryDialog } from "./CaptureDialogs";
import { PhotoCaptureHistory } from "./PhotoCaptureHistory";
import { talkingQuestions } from "./talking-questions";
import { useCaptureDraft } from "./useCaptureDraft";
import { useDiaryRun } from "./useDiaryRun";
import { publishDraftLength } from "./capture-draft-signal";
import { bookRecords, recordDateLabel, recordTitle } from "../sources/book-records";

const weekdays = ["日", "一", "二", "三", "四", "五", "六"];

function todayLabel(): string {
  const now = new Date();
  return uiDateLocale() === "en"
    ? new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", weekday: "long" }).format(now)
    : `${now.getMonth() + 1}月${now.getDate()}日\u3000周${weekdays[now.getDay()]}`;
}

export function BookNow({ revision, knowledgeBaseId }: { revision: number; knowledgeBaseId: string }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const navigate = useNavigate();
  const turn = useBookTurn();
  const legacyKey = `today.capture.${knowledgeBaseId}`;
  const capture = useCaptureDraft(knowledgeBaseId, legacyKey);
  const { draft } = capture;
  // 整理成功后原话已经进了日记，草稿才清空；没成功就留着。
  const diary = useDiaryRun(knowledgeBaseId, (finished) => {
    const target = finished.outputTarget;
    if (target?.kind !== "life-record" || target.captureId !== capture.draft.id) return;
    capture.reset();
    void capture.refresh().catch(capture.fail);
  });
  const [stashing, setStashing] = useState(false);
  const [savingOriginal, setSavingOriginal] = useState(false);
  const [savedOriginalId, setSavedOriginalId] = useState("");
  const [stashed, setStashed] = useState(false);
  const [needsModel, setNeedsModel] = useState(false);
  const [dialog, setDialog] = useState<"folder" | "history" | null>(null);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const { data: pages } = useApi<WikiPageSummary[]>("/api/pages?sources=true", revision);
  const { data: today } = useApi<TodayView>("/api/views/today", revision);
  const { data: batches } = useApi<SourceImportBatch[]>("/api/imports", revision);
  const organizing = Boolean(diary.runId);
  const busy = diary.starting || stashing || savingOriginal || (organizing && (!diary.run || !isTerminalRunStatus(diary.run.status)));
  const hasText = Boolean(draft.text.trim());
  const recent = useMemo(() => bookRecords(pages).filter((record) => record.kind === "notes").slice(0, 4), [pages]);
  const questionCount = today ? talkingQuestions(today, batches?.find((batch) => batch.journey)?.journey).length : 0;
  const pendingCount = capture.history.filter((entry) => entry.status === "draft" || entry.text !== (entry.originalText ?? entry.content)).length;

  function openHistory() {
    if (busy || !capture.ready) return;
    void capture.flush().then(() => capture.refresh()).then(() => setDialog("history")).catch(capture.fail);
  }

  function go(to: string) {
    if (turn) turn("forward", () => navigate(to)); else navigate(to);
  }

  function talkAboutDraft() {
    if (!hasText) return;
    openContextAgent({ mode: "read", prompt: draft.text, displayPrompt: draft.text, contextOverride: { scope: t("此刻"), title: t("随手记"), summary: t("先聊聊这段还没保存的话。已经写下的记录留在本机。"), suggestions: [], defaultMode: "read" } });
  }

  async function stash() {
    if (!hasText || busy) return;
    setStashing(true); setError(""); setSavedOriginalId("");
    try { await capture.stash(); setStashed(true); }
    catch (reason) { capture.fail(reason); }
    finally { setStashing(false); }
  }

  async function saveOriginal() {
    if (!hasText || busy || draft.status === "saved" || submitting.current) return;
    submitting.current = true; setSavingOriginal(true); setError(""); setSavedOriginalId(""); setStashed(false);
    try {
      const savedDraft = await capture.flush();
      const page = await api<{ id: string }>("/api/capture/original", { method: "POST", body: JSON.stringify({
        knowledgeBaseId, id: draft.id, revision: savedDraft?.revision || draft.revision, text: draft.text, folder: draft.folder, diaryDate: draft.diaryDate, diaryTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }) });
      setSavedOriginalId(page.id);
      capture.reset();
      void capture.refresh().catch(capture.fail);
    } catch (reason) { setError(reason instanceof Error ? reason.message : t("原文还在，没有保存成功。")); }
    finally { submitting.current = false; setSavingOriginal(false); }
  }

  async function submit() {
    if (!hasText || busy || submitting.current) return;
    submitting.current = true; setError(""); setSavedOriginalId(""); setStashed(false); setNeedsModel(false);
    try {
      const savedDraft = await capture.flush();
      const sent = await diary.start({ id: draft.id, revision: draft.revision, savedRevision: savedDraft?.revision, text: draft.text, folder: draft.folder, diaryDate: draft.diaryDate });
      setNeedsModel(!sent);
      if (sent) go("/organize");
    } catch { /* 没发出去的原因已经由 diary 带出来，原话留在输入框里。 */ }
    finally { submitting.current = false; }
  }

  // 小柴在页面外面看着：它靠这里知道这一段写了多少字，气泡里的「整理成日记」走的也是同一条路。
  const organizeFromCompanion = useRef(() => {});
  useEffect(() => { organizeFromCompanion.current = () => void submit(); });
  useEffect(() => { publishDraftLength(hasText ? draft.text.trim().length : 0); }, [draft.text, hasText]);
  useEffect(() => {
    const listener = () => organizeFromCompanion.current();
    window.addEventListener("organize-draft", listener);
    return () => window.removeEventListener("organize-draft", listener);
  }, []);

  function openCapture(source?: "photo") {
    const route = source ? `/capture?source=${source}` : "/capture";
    if (window.desktop) void openDesktopWindow(route, "capture"); else navigate(route);
  }

  const problem = error || capture.error || diary.error;
  const status = problem ? <span role="alert">{tr(problem)}</span>
    : busy ? <span role="status">{t("正在整理，原话已保留")}</span>
    : savedOriginalId ? <span role="status">{t("原文已留在本机，没有发给模型。")}<button type="button" className="lk" onClick={() => go(`${pageHref(savedOriginalId)}?from=source&kind=all`)}>{t("查看记录")}</button></span>
    : stashed ? <span role="status">{t("已暂存，稍后再整理")}</span>
    : needsModel ? <span role="alert">{t("还没有配置 AI 模型，暂时不能整理成日记。你写的原话已留在本机。")}<button type="button" className="lk" onClick={() => (window.desktop ? void openDesktopWindow("/preferences?tab=ai", "settings") : navigate("/preferences?tab=ai"))}>{t("去配置")}</button></span>
    : <span role="status">{capture.status}</span>;

  return <>
    <BookPage page="now" title={t("此刻")} sub={t("随手记一笔，不用想好再写")} tools={<>
      <button type="button" onClick={() => openContextAgent({ mode: "auto" })}>{t("和小柴聊聊 ›")}</button>
      <button type="button" disabled={busy || !capture.ready} onClick={openHistory}>{t("历史记录")}{pendingCount ? ` (${pendingCount})` : ""}</button>
      <button type="button" onClick={() => openCapture()}>{t("打开随手记")}</button>
      <button type="button" onClick={() => openCapture("photo")}>{t("找照片")}</button>
    </>}>
      <div className="wr">
        <div className="dl"><b>{todayLabel()}</b>{status}</div>
        <textarea className="ruled" aria-label={t("记一笔")} placeholder={t("此刻想记点什么？一句话也行……")} maxLength={50_000} disabled={busy} value={draft.text}
          onChange={event => { capture.setText(event.target.value); setStashed(false); setSavedOriginalId(""); setError(""); }}
          onKeyDown={event => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); if (organizing) go("/organize"); else void submit(); } }} />
        <div className="tl">
          <button type="button" className="chip" disabled={!hasText || busy || !capture.ready} onClick={talkAboutDraft}>{t("先聊聊这段")}</button>
          <button type="button" className="chip" disabled={!hasText || busy || !capture.ready} onClick={() => void stash()} title={t("先放起来，稍后再整理，不发给模型")}>{t("暂存")}</button>
          {draft.status !== "saved" ? <button type="button" className="chip" disabled={!hasText || busy || !capture.ready} onClick={() => void saveOriginal()}>{savingOriginal ? t("正在保存原文…") : t("只存原文")}</button> : null}
          <span className="tl-gap" aria-hidden="true" />
          <button type="button" className="folder-note" title={t("选择保存目录")} disabled={busy || !capture.ready || draft.status === "saved"} onClick={() => setDialog("folder")}><Icon name="folder" size={13} />{t("保存到")} {demo.folder(draft.folder)}<Icon name="down" size={11} /></button>
          <button type="button" className="btn red" disabled={organizing ? false : !hasText || busy || !capture.ready} title={t("整理成日记会把这段文字发给当前模型，只用来写成一篇日记。")} onClick={() => (organizing ? go("/organize") : void submit())}>{busy ? t("正在整理…") : t("整理成日记")}</button>
        </div>
        <p className="book-note trust">{t("整理成日记会发给当前模型；只存原文留在本机，不发送。")}</p>
        <div className="rec">
          <div className="rh"><span className="pencil-note">{t("最近写下的")}</span>
            <button type="button" className="lk" onClick={() => go("/questions")}>{questionCount === 1 ? t("有 1 个值得聊聊的问题 ›") : questionCount ? t("有 ${count} 个值得聊聊的问题 ›", { count: questionCount }) : t("值得聊聊的问题 ›")}</button></div>
          <div className="rg">
            {recent.length ? recent.map((record) => <button key={record.page.id} type="button" onClick={() => go(`${pageHref(record.page.id)}?from=source&kind=all`)}><time>{recordDateLabel(record.date)}</time><b>{recordTitle(demo.title(record.page.title))}</b></button>) : <p className="book-note">{pages && !busy ? t("还没有记录。写下第一条之后，这里会长出东西。") : ""}</p>}
          </div>
        </div>
      </div>
    </BookPage>
    {dialog === "history" && <CaptureHistoryDialog photoHistory={<PhotoCaptureHistory knowledgeBaseId={knowledgeBaseId} closeHistory={() => setDialog(null)} />} entries={capture.history} restore={capture.restore} remove={capture.remove} close={() => setDialog(null)} />}
    {dialog === "folder" && <CaptureFolderDialog knowledgeBaseId={knowledgeBaseId} folder={draft.folder} defaultFolder={capture.defaultFolder} choose={capture.chooseFolder} close={() => setDialog(null)} />}
    <PageAgentContext context={{ scope: t("此刻"), title: t("从此刻说起"), summary: t("听听最近发生的事，一起把生活慢慢理清。"), defaultMode: "read", suggestions: [t("我想聊聊最近发生的一件事。")] }} />
  </>;
}
