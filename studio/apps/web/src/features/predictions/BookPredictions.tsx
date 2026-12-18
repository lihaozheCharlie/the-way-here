import { useEffect, useState } from "react";
import type { PredictionView, PredictionThoughtKind } from "@the-way-here/shared";
import { api } from "../../api";
import { useApi } from "../../shared/use-api";
import { BookPage } from "../../shared/book/BookPage";
import { PageAgentContext } from "../desktop/InspectorContext";
import "../../styles/book/book-predictions.css";
import { PredictionProgress, UnderstandingDetails } from "./PredictionSetup";
import { LockedUnderstanding } from "./LockedUnderstanding";
import { FutureBook } from "./Futures";
import { TextArea } from "../../shared/form-controls";
import { demoJsonText, overlayDemoJson, useI18n } from "../../shared/i18n";

/** 还没有预测、或者了解度不够时的那一页：先扫描，再预测。有了预测之后是 FutureBook 的目录和纸页。 */
export function PredictionContent({ view, refresh, busy, scan }: { view: PredictionView; refresh: (thoughts: string, kind: PredictionThoughtKind) => void; busy: boolean; scan?: () => void }) {
  const locked = !view.understanding.unlocked;
  const [thoughts, setThoughts] = useState(view.thoughts || "");
  const [thoughtKind, setThoughtKind] = useState<PredictionThoughtKind>(view.thoughtKind || "update");

  const { t, locale } = useI18n();
  const maximum = 4000;
  const generating = busy || view.status === "running" || view.understanding.scanStatus === "running";
  const storedThoughts = view.thoughts || "";
  const [thoughtsFocused, setThoughtsFocused] = useState(false);
  const englishThoughts = demoJsonText(view.knowledgeBaseId, locale, "predictions/state.json", "$.thoughts", storedThoughts);
  const shownThoughts = !thoughtsFocused && thoughts === storedThoughts ? englishThoughts : thoughts;
  const understanding = overlayDemoJson(view.knowledgeBaseId, locale, "predictions/state.json", view.understanding, "$.assessment");
  const submit = () => refresh(thoughts === storedThoughts ? storedThoughts : thoughts, thoughtKind);
  if (locked && !view.report) return <>
    <PredictionProgress score={understanding} />
    <LockedUnderstanding score={understanding} scan={scan} busy={generating} />
    {understanding.scannedAt && <UnderstandingDetails score={understanding} />}
  </>;
  if (!view.report) return <>
    <PredictionProgress score={view.understanding} />
    <section className="prediction-ready" aria-labelledby="prediction-ready-heading" aria-busy={generating}>
      <span className="prediction-qualified">{t("了解程度 ${score}/100 · 已达标", { score: understanding.score })}</span>
      <h2 id="prediction-ready-heading">{t("看看未来的几种可能")}</h2>
      <p>{t("从你的经历和选择出发，梳理接下来可能走向的生活。")}</p>
      <button type="button" className="prediction-cta" disabled={generating} onClick={submit}>{view.understanding.scanStatus === "running" ? t("正在扫描…") : generating ? t("正在预测…") : t("预测未来")}</button>
      {view.status === "running" && <p role="status">{view.progress ? t(view.progress) : t("正在梳理可能的路径，完成后会显示在这里。")}</p>}
      {view.error && <p className="prediction-notice prediction-error" role="alert">{t("这次预测没有完成：${error}。请重试。", { error: view.error })}</p>}
      <details className="prediction-ready-thoughts">
        <summary>{t("补充你的想法（可选）")}</summary>
        <label htmlFor="prediction-thoughts">{t("你喜欢什么，想成为什么样的人？")}</label>
        <TextArea id="prediction-thoughts" rows={3} maxLength={maximum} value={shownThoughts} disabled={generating} onFocus={() => setThoughtsFocused(true)} onBlur={() => setThoughtsFocused(false)} onChange={event => {setThoughts(event.target.value);setThoughtKind("update");}} placeholder={t("一句话也可以，不填写也能开始预测。")} />
        <p>{t("仅用于本次预测，不会写入原始记录。")} · {shownThoughts.length} / {maximum}</p>
      </details>
      {understanding.scanStatus === "running" && <p role="status">{t("正在重新阅读资料，扫描完成后即可继续。")}</p>}
      {understanding.error && <p className="prediction-notice prediction-error" role="alert">{t(understanding.error)}</p>}
    </section>
    <UnderstandingDetails score={understanding} compact />
  </>;
}

export function Predictions({ knowledgeBaseId }: { knowledgeBaseId: string }) {
  const { t, locale } = useI18n();
  const [localRevision, setLocalRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [requestError, setRequestError] = useState("");
  const { data, error, refreshError } = useApi<PredictionView>(`/api/predictions?knowledgeBaseId=${encodeURIComponent(knowledgeBaseId)}`, localRevision);
  useEffect(() => {
    const events = new EventSource("/api/events");
    let timer: ReturnType<typeof setTimeout>;
    const refreshView = () => { clearTimeout(timer); timer = setTimeout(() => setLocalRevision(value => value + 1), 300); };
    // "library": a result another device produced arrived with the content.
    for (const event of ["open", "prediction", "index", "file", "library"]) events.addEventListener(event, refreshView);
    return () => { clearTimeout(timer); events.close(); };
  }, []);
  useEffect(() => {
    if (data?.status !== "running" && data?.understanding.scanStatus !== "running" && !busy) return;
    const timer = window.setInterval(() => setLocalRevision(value => value + 1), 5000);
    return () => window.clearInterval(timer);
  }, [data?.status, data?.understanding.scanStatus, busy]);
  async function refresh(thoughts: string, scanning = false, thoughtKind: PredictionThoughtKind = "update") {
    setBusy(true); setRequestError("");
    try { await api(scanning ? "/api/predictions/scan" : "/api/predictions/refresh", { method: "POST", body: JSON.stringify({ knowledgeBaseId, thoughts, thoughtKind }) }); setLocalRevision(value => value + 1); }
    catch (reason: any) { setRequestError(reason.message); }
    finally { setBusy(false); }
  }
  const view = data && data.knowledgeBaseId === knowledgeBaseId ? data : undefined;
  const failure = error || refreshError;
  const summary = view?.report ? demoJsonText(knowledgeBaseId, locale, "predictions/state.json", "$.report.current", view.report.current)
    : t("从真实经历聊起，慢慢理解你想成为的人。");
  const alert = requestError || failure;
  const notice = alert ? <p className="book-note" role="alert">{t(alert)}</p> : undefined;
  const agent = <PageAgentContext context={{ scope: t("看见未来"), title: t("聊聊未来的可能性"), summary, defaultMode: "read", suggestions: [t("这条预测里有哪些假设还需要我补充？"), t("我想说说自己想成为什么样的人。")] }} />;
  // 有了预测：目录加一条路一页纸，由 FutureBook 自己排版和翻页。
  if (view?.report) return <>
    <FutureBook key={knowledgeBaseId} view={view} report={overlayDemoJson(knowledgeBaseId, locale, "predictions/state.json", view.report, "$.report")} alert={notice}
      generating={busy} scanning={view.understanding.scanStatus === "running"} canPredict={view.understanding.unlocked} refresh={(thoughts, kind) => void refresh(thoughts, false, kind)} />
    {agent}
  </>;
  return <>
    <BookPage page="futures" title={t("看见未来")} sub={t("基于过去的选择和习惯，看看未来可能通向的几条路。")}>
      <div className="wr fut-body">
        {notice}
        {!view ? <div className="prediction-page" role={failure ? "alert" : "status"}><p>{failure ? t(failure) : t("正在整理对你的了解…")}</p>
          {failure && <button type="button" className="btn" onClick={() => setLocalRevision(value => value + 1)}>{t("重试")}</button>}</div>
          : <div className="prediction-page"><PredictionContent key={knowledgeBaseId} view={view} busy={busy} scan={() => void refresh("", true)} refresh={(thoughts, kind) => void refresh(thoughts, false, kind)} /></div>}
      </div>
    </BookPage>
    {agent}
  </>;
}
