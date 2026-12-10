import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { createPortal } from "react-dom";
import type { DreamCollection, DreamEnvironment, DreamPointCandidate, DreamPointDescription, DreamPointInput, DreamRun, DreamRunListItem } from "@the-way-here/shared";
import { api } from "../../api";
import { useApi } from "../../shared/use-api";
import { useBookTurn } from "../../shared/book/turn";
import { BookPage } from "../../shared/book/BookPage";
import { useColumnPager } from "../../shared/book/paging";
import { PageAgentContext } from "../desktop/InspectorContext";
import { openContextAgent } from "../collaboration/model";
import { ConfirmDeleteDialog } from "../../shared/ConfirmDeleteDialog";
import { tr, useI18n } from "../../shared/i18n";
import { DescribeDream, PrepareDream } from "./DreamInputs";
import { DreamPoints } from "./DreamPoints";
import { DreamProgress } from "./DreamProgress";
import { DreamDetail, DreamFork } from "./DreamDetail";
import { dreamActive, dreamFinished, dreamStatuses, dreamTitle, pointInput, pointKey, type PathNode } from "./dream-model";

type Workspace = { knowledgeBaseId: string; decisions: DreamPointCandidate[]; described: DreamPointCandidate[]; collection: DreamCollection };
const emptyCollection: DreamCollection = { favorites: [], insights: [] };
type Preparation = { point: DreamPointCandidate; environment?: DreamEnvironment; initial?: DreamPointInput; previousRunId?: string; nonce: number; correcting?: boolean };

/** 梦境页签：首页、入梦点、描述、准备、进度、详情与洞察，一本手记里的几页。 */
export function Dreams({ knowledgeBaseId }: { knowledgeBaseId: string }) {
  const { "*": path = "" } = useParams();
  const go = useNavigate();
  const location = useLocation();
  const turn = useBookTurn();
  const query = "?knowledgeBaseId=" + encodeURIComponent(knowledgeBaseId);
  const [revision, refresh] = useState(0);
  const [filter, setFilter] = useState<"all" | "live" | "done" | "star">("all");
  const [entry, setEntry] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DreamRun>();
  const [loadingPoint, setLoadingPoint] = useState(false);
  const [error, setError] = useState("");
  const [fresh, setFresh] = useState<string[]>([]);
  const [discovery, setDiscovery] = useState<number>();
  const [discovering, setDiscovering] = useState(false);
  const [preparation, setPreparation] = useState<Preparation>();
  const [fork, setFork] = useState<{ title: string; sourceRunId?: string; date?: string; scenario?: string }>();
  const [deletedRuns, setDeletedRuns] = useState<string[]>([]);
  const prepSequence = useRef(0);
  const data = useApi<Workspace>("/api/dreams/workspace" + query, revision);
  const candidates = useApi<{ points: DreamPointCandidate[] }>("/api/dreams/points" + query, revision);
  const history = useApi<{ runs: DreamRunListItem[] }>("/api/dreams" + query, revision);
  const [runId, mode] = path.split("/");
  const detail = useApi<DreamRun>(runId && !["points", "describe", "prepare", "insights"].includes(runId) ? `/api/dreams/${encodeURIComponent(runId)}${query}` : "", revision);
  // 后台刷新失败时先留在上一份快照上；只有真的不存在（或 SSE 通知删除）才换成错误页。
  const run = runId && detail.data?.id === runId && detail.data?.knowledgeBaseId === knowledgeBaseId && !deletedRuns.includes(runId) ? detail.data : undefined;
  const runs = history.data?.runs ?? [];
  const previousAvailable = !!run?.previousRunId && runs.some(item => item.id === run.previousRunId);
  const previous = useApi<DreamRun>(run?.previousRunId && previousAvailable && mode !== "progress" ? `/api/dreams/${encodeURIComponent(run.previousRunId)}${query}` : "", revision);
  const known = data.data?.knowledgeBaseId === knowledgeBaseId ? data.data : undefined;
  const collection = known?.collection ?? emptyCollection;
  const preferences = collection.pointPreferences ?? {};
  const points = [...(known?.decisions ?? []), ...(candidates.data?.points ?? [])];
  const update = () => refresh(x => x + 1);
  const pending = runs.some(dreamActive) || !!(run && dreamActive(run));
  useEffect(() => {
    const events = new EventSource("/api/events");
    const dream = (event: Event) => { try {
      const payload = JSON.parse((event as MessageEvent).data) as { id?: string; knowledgeBaseId?: string; deleted?: boolean };
      if (payload.knowledgeBaseId !== knowledgeBaseId) return;
      if (payload.deleted && payload.id) setDeletedRuns(current => current.includes(payload.id!) ? current : [...current, payload.id!]);
      update();
    } catch {} };
    events.addEventListener("dream", dream);
    // 另一台设备完成或删除的梦，会随内容变化一起到达。
    events.addEventListener("library", event => { try {
      const payload = JSON.parse((event as MessageEvent).data) as { knowledgeBaseId?: string; part?: string };
      if (payload.knowledgeBaseId === knowledgeBaseId && payload.part === "dreams") update();
    } catch {} });
    events.addEventListener("open", update);
    events.addEventListener("index", update);
    return () => events.close();
  }, [knowledgeBaseId]);
  useEffect(() => { setDeletedRuns([]); }, [knowledgeBaseId]);
  useEffect(() => {
    if (!pending) return;
    const timer = window.setInterval(update, 6000);
    return () => window.clearInterval(timer);
  }, [pending]);
  useEffect(() => { setError(""); }, [path]);
  // 描述到一半丢下的分岔，不能漏到之后某一次描述里。
  useEffect(() => { if (path !== "describe") setFork(undefined); }, [path]);

  async function act<T>(operation: () => Promise<T>, done?: (value: T) => void) {
    setBusy(true); setError("");
    try { const result = await operation(); done?.(result); update(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  }
  const post = <T,>(url: string, body?: unknown) => api<T>(url, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
  const inspect = (point: DreamPointInput) => post<DreamEnvironment>("/api/dreams/environment", { knowledgeBaseId, point });

  /** 翻页动画里换地址；不在书里（单独窗口）时直接换。 */
  function navigate(to: string) {
    if (turn) turn("forward", () => go(to)); else go(to);
  }

  function prepare(point: DreamPointCandidate, initial?: DreamPointInput, previousRunId?: string, correcting?: boolean) {
    const nonce = ++prepSequence.current;
    setPreparation({ point, initial, previousRunId, nonce, correcting });
    navigate("/dreams/prepare");
    if (initial?.decisionAt || point.suggestedDecisionAt) {
      setLoadingPoint(true);
      void inspect({ ...point.source, decisionAt: initial?.decisionAt ?? point.suggestedDecisionAt })
        .then(environment => setPreparation(current => current?.nonce === nonce ? { ...current, environment } : current))
        .catch(() => undefined)
        .finally(() => { if (prepSequence.current === nonce) setLoadingPoint(false); });
    } else setLoadingPoint(false);
  }

  function saveDescription(description: DreamPointDescription, enter: boolean) {
    const proposed = { ...description, scenario: fork?.scenario };
    void act(() => post<DreamPointCandidate>("/api/dreams/points" + query, proposed), point => {
      if (enter) prepare(point, undefined, fork?.sourceRunId); else navigate("/dreams/points?tab=mine");
      setEntry(""); setFork(undefined);
    });
  }
  function start(point: DreamPointInput) {
    void act(() => post<DreamRun>("/api/dreams", { knowledgeBaseId, point, previousRunId: preparation?.previousRunId }),
      result => navigate(`/dreams/${result.id}/progress`));
  }
  function discover() {
    setDiscovering(true); setDiscovery(undefined); setError("");
    void post<{ points: DreamPointCandidate[] }>("/api/dreams/discover" + query).then(result => {
      setFresh(result.points.map(point => pointKey(point.source))); setDiscovery(result.points.length); update();
    }).catch(reason => setError(reason.message)).finally(() => setDiscovering(false));
  }
  function rerun(current: DreamRun, node?: PathNode, correcting = false) {
    prepare({ source: current.point.source, title: current.point.title, suggestedDecisionAt: current.point.decisionAt }, {
      ...pointInput(current), reviewFocus: node ? [node.date, node.label].filter(Boolean).join(" · ").slice(0, 300) : undefined,
    }, current.id, correcting);
  }
  function forkFrom(current: DreamRun, node: PathNode) {
    setFork({ title: tr("如果在「${label}」再选一次", { label: node.label }), sourceRunId: current.id, date: node.date ?? (node.year ? String(node.year) : undefined),
      scenario: `承接上一份梦境中的假设情境：${node.text}`.slice(0, 2400) });
    setEntry("");
    navigate("/dreams/describe");
  }

  const alert = error || (["", "points", "insights"].includes(path) ? history.error || history.refreshError || data.error || data.refreshError || candidates.error || candidates.refreshError : undefined);
  const alertLine = alert ? <p className="book-note" role="alert">{tr(alert)}
    <button type="button" className="lk" onClick={() => { setError(""); update(); }}>{tr("刷新")}</button>
    {alert.includes("更适合聊聊") && <button type="button" className="lk" onClick={() => openContextAgent({ mode: "read", attachedContext: preparation ? {
      topicId: `dream-point-${pointKey(preparation.point.source)}`, title: preparation.point.title,
      currentUnderstanding: preparation.point.notes?.situation ?? preparation.point.title,
      reason: "用户想聊聊这个时刻的经历和感受。",
    } : undefined })}>{tr("聊聊这段")}</button>}</p> : null;

  let content;
  if (path === "points") content = <DreamPoints key={location.search} points={points} described={known?.described ?? []} runs={runs} fresh={fresh}
    discovering={discovering} discovery={discovery} choose={prepare} describe={() => navigate("/dreams/describe")} discover={discover}
    preferences={preferences} busy={busy} loading={(data.loading && !known) || (candidates.loading && !candidates.data)}
    alert={alertLine} initialTab={new URLSearchParams(location.search).get("tab") ?? undefined}
    prefer={(key, preference) => void act(() => post("/api/dreams/points/preference" + query, { key, preference }))} inspect={inspect} />;
  else if (path === "describe") content = <DescribeDream initial={fork?.title ?? entry} initialDate={fork?.date} scenario={fork?.scenario} busy={busy} save={saveDescription} alert={alertLine} />;
  else if (path === "prepare") content = preparation ? loadingPoint ? <DreamPageFrame page="dprep"><p className="book-note" role="status">{tr("正在查看入梦环境…")}</p></DreamPageFrame> :
    <PrepareDream key={preparation.nonce} {...preparation} busy={busy} start={start} inspect={inspect} alert={alertLine} cancel={() => navigate("/dreams/points")}
      recommend={async (point, signal) => (await api<{ suggestions: string[] }>("/api/dreams/suggestions", {
        method: "POST", body: JSON.stringify({ knowledgeBaseId, point }), signal,
      })).suggestions} /> :
    <DreamPageFrame page="dprep"><div className="dempty"><b>{tr("先选择一个入梦点")}</b>
      <button type="button" className="btn" onClick={() => navigate("/dreams/points")}>{tr("浏览入梦点")}</button></div></DreamPageFrame>;
  else if (path === "insights") content = <Insights collection={collection} alert={alertLine} navigate={navigate} />;
  else if (run) content = dreamActive(run) || mode === "progress" || !run.report ? <DreamProgress run={run} busy={busy} alert={alertLine}
    cancel={() => void act(() => post(`/api/dreams/${run.id}/cancel${query}`))}
    resume={() => void act(() => post(`/api/dreams/${run.id}/resume${query}`))} again={() => rerun(run)} navigate={navigate} /> :
    <DreamDetail key={run.id} run={run} previous={previousAvailable && !previous.error && previous.data?.id === run.previousRunId ? previous.data : undefined}
      previousMissing={!!history.data && !previousAvailable} collection={collection} busy={busy} alert={alertLine}
      favorite={() => void act(() => post(`/api/dreams/${run.id}/favorite${query}`, { on: !collection.favorites.includes(run.id) }))}
      rerun={() => rerun(run)} save={key => void act(() => post(`/api/dreams/${run.id}/insights${query}`, { key }))}
      correct={node => rerun(run, node, true)} fork={node => forkFrom(run, node)} />;
  else if (path) content = detail.error ? <DreamPageFrame page="ddetail"><div className="dempty"><b>{tr("无法打开这个梦境")}</b><p>{tr(detail.error)}</p>
    <button type="button" className="btn" onClick={() => navigate("/dreams")}>{tr("返回梦境")}</button></div></DreamPageFrame>
    : <DreamPageFrame page="ddetail"><p className="book-note" role="status">{tr("正在打开梦境…")}</p></DreamPageFrame>;
  else content = <DreamHome runs={runs} points={points} collection={collection} preferences={preferences} filter={filter} setFilter={setFilter}
    entry={entry} setEntry={setEntry} busy={busy} loading={history.loading && !runs.length} alert={alertLine} prepare={prepare} navigate={navigate} onDelete={setDeleteTarget} />;

  return <>
    {content}
    {deleteTarget && createPortal(<ConfirmDeleteDialog title={tr("删除这个梦境？")}
      description={tr(dreamActive(deleteTarget) ? "这次推演会停止，梦境档案将从本机删除。" : "梦境档案将从本机删除。")}
      itemName={`${dreamTitle(deleteTarget)} · ${new Date(deleteTarget.createdAt).toLocaleString()}`}
      impact={tr("此操作无法撤销。已收藏为洞察的内容会留在「已有理解」。")} confirmLabel={tr("删除梦境")}
      onClose={() => setDeleteTarget(undefined)} onConfirm={async () => {
        await api(`/api/dreams/${deleteTarget.id}${query}`, { method: "DELETE" });
        update();
      }} />, document.body)}
    <PageAgentContext context={{ scope: tr("梦境"), title: run ? dreamTitle(run) : tr("聊聊另一个选择"), summary: run?.report?.summary,
      defaultMode: "read", suggestions: [tr("这段推演用了哪些依据？"), tr("我想补充当时的处境。")] }} />
  </>;
}

/** 只有提示行的一页：加载中、打开失败这类占位。 */
function DreamPageFrame({ page, children }: { page: "dprep" | "ddetail"; children?: React.ReactNode }) {
  return <BookPage page={page}><div className="wr">{children}</div></BookPage>;
}

type HomeProps = {
  runs: DreamRunListItem[]; points: DreamPointCandidate[]; collection: DreamCollection;
  preferences: NonNullable<DreamCollection["pointPreferences"]>; filter: "all" | "live" | "done" | "star"; setFilter: (value: "all" | "live" | "done" | "star") => void;
  entry: string; setEntry: (value: string) => void; busy: boolean; loading: boolean; alert?: React.ReactNode;
  prepare: (point: DreamPointCandidate) => void; navigate: (to: string) => void; onDelete: (run: DreamRunListItem) => void;
};

/** 梦境首页：今晚在哪里入梦，加上已有的梦，像目录一样翻着看。 */
function DreamHome({ runs, points, collection, preferences, filter, setFilter, entry, setEntry, busy, loading, alert, prepare, navigate, onDelete }: HomeProps) {
  const { t } = useI18n();
  const [listRoot, listCols, pager] = useColumnPager(filter);
  const shown = runs.filter(item => filter === "all" || filter === "live" && dreamActive(item) || filter === "done" && dreamFinished(item) || filter === "star" && collection.favorites.includes(item.id));
  const suggestions = points.filter(point => preferences[pointKey(point.source)] !== "ignored").slice(0, 3);
  return <BookPage page="dream" title={t("今晚，在哪里入梦？")} sub={t("描述一个你想重新选择的时刻，或者从人生阶段里挑一个。")} pager={pager}
    tools={<>
      <button type="button" data-to="/dreams/points" onClick={() => navigate("/dreams/points")}>{t("入梦点")}</button>
      <button type="button" data-to="/dreams/insights" onClick={() => navigate("/dreams/insights")}>{t("已收藏的洞察 ${count}", { count: collection.insights.length })}</button>
      <button type="button" data-to="/predict-self" onClick={() => navigate("/predict-self")}>{t("看见未来 ›")}</button>
    </>}>
    <div className="wr">
      {alert}
      <form className="ask" onSubmit={event => { event.preventDefault(); if (entry.trim()) navigate("/dreams/describe"); }}>
        <input aria-label={t("描述入梦点")} placeholder={t("例如：如果当年我选了另一个专业……")} value={entry} maxLength={300} onChange={event => setEntry(event.target.value)} />
        <button className="btn red" disabled={!entry.trim() || busy}>{t("描述并入梦")}</button>
      </form>
      <p className="pencil-note ask-note">{suggestions.length ? t("或从人生阶段里挑") : t("可以从这样的假如说起")}</p>
      <div className="flt">
        {suggestions.length ? suggestions.map(point => <button type="button" key={pointKey(point.source)} className="chip" onClick={() => prepare(point)}>
          {point.title} <small>{point.suggestedDecisionAt?.earliest.slice(0, 7)}</small></button>) :
          [t("如果大学选了另一个专业"), t("如果毕业时没有留在这座城市"), t("如果当年接受了那个 offer")].map(text =>
            <button type="button" key={text} className="chip" onClick={() => { setEntry(text); document.querySelector<HTMLInputElement>(".ask input")?.focus(); }}>{text}</button>)}
        <button type="button" className="lk sm" onClick={() => navigate("/dreams/points")}>{t("全部入梦点 · 重新发现 ›")}</button>
      </div>
      <div className="lh2"><span className="h2">{t("我的梦境")} <small>{t("${count} 个梦", { count: runs.length })}</small></span>
        <div className="lt sm" role="group" aria-label={t("梦境筛选")}>
          {([["all", t("全部")], ["live", t("做梦中")], ["done", t("已醒来")], ["star", t("已收藏")]] as const).map(([key, label]) =>
            <button type="button" key={key} className={filter === key ? "on" : ""} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>)}
        </div>
      </div>
      <div className="pgs dpg" ref={listRoot} aria-label={t("我的梦境")}><div className="cols" ref={listCols}>
        <div className="dgrid2">
          {loading ? <p className="book-note" role="status">{t("正在打开梦境…")}</p> :
            shown.length ? shown.map(item => <article className="dcard" key={item.id}>
              <button type="button" className="dc" onClick={() => navigate(`/dreams/${item.id}${dreamActive(item) ? "/progress" : ""}`)}>
                <span className={`dst${dreamActive(item) ? " live" : ""}`}>{cardStatus(item, t)}</span>
                <b>{dreamTitle(item)}</b>
                <em>{(dreamActive(item) && item.updates?.at(-1)?.text) || item.point.decisionAt.earliest}</em>
                <DreamFork count={(item.branchCount ?? item.progress?.total ?? item.point.alternatives?.length ?? 2) + 1} />
                <small><span>{item.finishedAt ? new Date(item.finishedAt).toLocaleDateString() : item.point.decisionAt.earliest}{collection.favorites.includes(item.id) ? t(" · 已收藏") : ""}</span>
                  <span>{t("打开梦境 →")}</span></small>
              </button>
              <button type="button" className="dx" title={t("删除梦境")} aria-label={t("删除梦境「${title}」", { title: dreamTitle(item) })} onClick={() => onDelete(item)}>×</button>
            </article>) :
            <div className="dempty">{t(filter === "all" ? "还没有梦" : filter === "star" ? "还没有收藏的梦" : "这个分类里暂时没有梦")}
              {filter === "all" ? <p>{t("选一个入梦点，第一个梦会出现在这里。")}</p> : null}</div>}
        </div>
      </div></div>
    </div>
  </BookPage>;
}

function cardStatus(item: DreamRunListItem, t: (key: string, params?: Record<string, string | number>) => string): string {
  const base = item.status === "ready" && item.verification === "unreviewed" ? t("未核对的梦")
    : item.status === "partial" && item.resumable ? t("核对未完成") : t(dreamStatuses[item.status]);
  return base + (dreamActive(item) && item.progress ? t(" · ${finished}/${total} 条", { finished: item.progress.finished, total: item.progress.total }) : "");
}

/** 已收藏的洞察：从梦里带回来的话，一页页翻。 */
function Insights({ collection, alert, navigate }: { collection: DreamCollection; alert?: React.ReactNode; navigate: (to: string) => void }) {
  const { t } = useI18n();
  const [listRoot, listCols, pager] = useColumnPager(collection.insights.length);
  return <BookPage page="dins" title={t("从梦境带回的洞察")} sub={t("已收藏的洞察")} pager={pager}
    tools={collection.insights.length ? <button type="button" onClick={() => navigate("/dreams")}>{t("返回梦境")}</button> : undefined}>
    <div className="wr">
      {alert}
      <div className="pgs dinsl" ref={listRoot} aria-label={t("已收藏的洞察")}><div className="cols" ref={listCols}>
        <div className="dlist">
          {collection.insights.length ? collection.insights.map(item => <div className="ins" key={item.runId + item.key + item.savedAt}>
            <p>{item.text}</p>
            {item.sourceDeleted ? <small>{t("来源梦境已删除")}</small> :
              <button type="button" className="lk sm" onClick={() => navigate(`/dreams/${item.runId}`)}>{t("回到梦境")}</button>}
          </div>) :
          <div className="dempty"><b>{t("还没有收藏的洞察")}</b>
            <button type="button" className="btn" onClick={() => navigate("/dreams")}>{t("返回梦境")}</button></div>}
        </div>
      </div></div>
    </div>
  </BookPage>;
}
