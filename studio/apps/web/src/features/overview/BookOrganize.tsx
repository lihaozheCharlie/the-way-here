import { useMemo } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { isTerminalRunStatus, type WikiPage, type WikiPageSummary, type WikiRun } from "@the-way-here/shared";
import { BookPage, PagerMore } from "../../shared/book/BookPage";
import { useColumnPager } from "../../shared/book/paging";
import { useBookTurn } from "../../shared/book/turn";
import { apiPageHref, pageHref } from "../../shared/routing";
import { useApi } from "../../shared/use-api";
import { useDemoLabels, useI18n } from "../../shared/i18n";
import { PageAgentContext } from "../desktop/InspectorContext";
import { openContextAgent } from "../collaboration/model";
import { bookRecords, recordDateLabel, recordThreads, recordTitle } from "../sources/book-records";
import { useDiaryRun } from "./useDiaryRun";

/** 整理日记只做这三件事，每一步都对应任务里真实发生的信号；它不改已有理解，所以不列「更新已有理解」。 */
const steps = [
  { title: "读原话", note: "把你写下的和说过的，原样留住" },
  { title: "写成当天的日记", note: "只整理，不添油加醋" },
  { title: "牵出人与阶段", note: "把日记里提到的人物和阶段连起来" },
] as const;

/** 进度：0 还在读，1 在写，2 在连人与阶段，3 都做完了。 */
function diaryStep(run: WikiRun | undefined): number {
  if (!run) return 0;
  if (run.result?.outputSavedAt) return steps.length;
  if (run.result?.outputSaveStartedAt) return 2;
  return run.events.some((event) => event.kind === "agent" && event.method === "turn.started") || run.status !== "preparing" ? 1 : 0;
}

/** 整理成日记的进度与结果：左边是原话，右边是这件事做到了哪一步。 */
export function BookOrganize({ revision, knowledgeBaseId }: { revision: number; knowledgeBaseId: string }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const navigate = useNavigate();
  const turn = useBookTurn();
  const diary = useDiaryRun(knowledgeBaseId, `capture.${knowledgeBaseId}`, `today.capture.${knowledgeBaseId}`);
  const { run } = diary;
  const pageId = run?.result?.outputPageId;
  const original = run?.outputTarget?.kind === "life-record" ? run.outputTarget.originalText : "";
  const [originalRoot, originalCols, originalPager] = useColumnPager(original);
  const { data: page } = useApi<WikiPage>(pageId ? apiPageHref(pageId) : "", revision);
  const { data: list } = useApi<WikiPageSummary[]>(pageId ? "/api/pages?sources=true" : "", revision);
  const originalLines = useMemo(() => original.split("\n").filter((line) => line.trim()), [original]);
  const record = useMemo(() => (list && pageId ? bookRecords(list).find((item) => item.page.id === pageId) : undefined), [list, pageId]);

  if (!run && !diary.runId) return <Navigate replace to="/" />;

  const done = Boolean(pageId);
  const failed = run ? isTerminalRunStatus(run.status) && !done : false;
  const step = diaryStep(run);
  const threads = page ? recordThreads(page).slice(0, 6) : [];
  const title = page ? recordTitle(demo.title(page.title)) : "";
  const date = record ? recordDateLabel(record.date) : "";

  function go(direction: "forward" | "backward", to: string) {
    if (turn) turn(direction, () => navigate(to)); else navigate(to);
  }
  function talk() {
    if (!page) return;
    openContextAgent({ mode: "auto", contextOverride: { scope: t("生活记录"), title, pageId: page.id, summary: page.excerpt, defaultMode: "read", suggestions: [t("写下这些的时候，我最在意的是哪一句？")] } });
  }
  function anew() {
    diary.dismiss();
    go("backward", "/");
  }

  const result = done && page ? <>
    <div className="pencil-note">{t("整理结果")}</div>
    <div className="bk1">{t("写进了 生活记录　·　${date}", { date })}</div>
    <div className="bk2">{title}</div>
    <div className="pencil-note gap">{t("牵出的线索")}</div>
    <div>{threads.map((item) => <Link key={item.id} className="chip" to={pageHref(item.id)}>{demo.title(item.title)}</Link>)}
      {threads.length ? null : <span className="book-note">{t("这篇日记还没有牵出别的线索。")}</span>}</div>
    <div className="bact">
      <button type="button" className="btn red" onClick={() => go("forward", `${pageHref(page.id)}?from=source&kind=${record?.kind ?? "notes"}`)}>{t("读这篇日记")}</button>
      <button type="button" className="btn" onClick={talk}>{t("顺着聊聊")}</button>
      <button type="button" className="btn" onClick={anew}>{t("再记一笔")}</button>
    </div>
  </> : <>
    <div className="pencil-note">{failed ? t("停在这里") : t("进度")}</div>
    <ul className="bl">
      {steps.map((item, index) => {
        const state = index < step || done ? "ok" : index === step && !failed ? "run" : "wait";
        return <li key={item.title} className={`bs ${state}`}><span className="bm" aria-hidden="true">{state === "ok" ? "✓" : state === "run" ? "…" : ""}</span><span className="bt"><b>{t(item.title)}</b><small>{t(item.note)}</small></span></li>;
      })}
    </ul>
    {failed ? <p className="book-note" role="alert">{diary.error || t("整理未完成，原话已保留，可以再次发送。")}</p> : null}
    {run?.status === "waiting-approval" ? <p className="book-note">{t("有一处需要你确认，整理才会继续。")}<button type="button" className="lk" onClick={() => window.dispatchEvent(new Event("show-inspector"))}>{t("去确认 ›")}</button></p> : null}
    {diary.error && !failed ? <p className="book-note" role="status">{t(diary.error)}</p> : null}
    {failed ? <div className="bact"><button type="button" className="btn" onClick={() => go("backward", "/")}>{t("回到此刻再试一次")}</button></div> : null}
  </>;

  return <>
    <BookPage page="organize" title={t("整理成日记")} sub={done ? t("整理完了，原话都留着") : failed ? t("这次没有整理完") : t("正在把原话整理成今天的日记，可以先去翻翻别的")}>
      <div className="wr">
        <div className="bgrid">
          <div className="bq">
            <div className="pencil-note">{t("原话")}</div>
            <div className="pgs bqp" ref={originalRoot} aria-label={t("原话")}><div className="cols" ref={originalCols}>
              {originalLines.map((line, index) => <p key={index}>{line}</p>)}
            </div></div>
            <PagerMore pager={originalPager} className="bqp" />
          </div>
          <div className="bres" aria-live="polite">{result}</div>
        </div>
      </div>
    </BookPage>
    <PageAgentContext context={{ scope: t("此刻"), title: t("整理成日记"), summary: done && page ? page.excerpt : original.slice(0, 200), pageId: done ? pageId : undefined, defaultMode: "read", suggestions: [] }} />
  </>;
}
