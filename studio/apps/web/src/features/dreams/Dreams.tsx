import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import type { DreamCollection, DreamEnvironment, DreamPointCandidate, DreamPointDescription, DreamPointInput, DreamRun, DreamRunListItem } from "@the-way-here/shared";
import { api } from "../../api";
import { useApi } from "../../shared/use-api";
import { useBookTurn } from "../../shared/book/turn";
import { BookPage } from "../../shared/book/BookPage";
import { ChapterCatalog, type CatalogEntry, type CatalogGroup } from "../../shared/book/ChapterCatalog";
import { useColumnPager } from "../../shared/book/paging";
import { PageAgentContext } from "../desktop/InspectorContext";
import { openContextAgent } from "../collaboration/model";
import { tr, useDemoLabels, useI18n } from "../../shared/i18n";
import { DescribeDream, PointTools, PrepareDream, type Failure } from "./DreamInputs";
import { DreamPoints } from "./DreamPoints";
import { DreamProgress } from "./DreamProgress";
import { DreamDetail } from "./DreamDetail";
import { dreamActive, dreamDay, dreamFinished, dreamStatuses, dreamTitle, eventData, focusHint, forkScenario, pointInput, pointKey, type PathNode } from "./dream-model";
import { DreamDeleteSheet, type DeletableDream } from "./DreamDeleteSheet";
import { PagePeek } from "./PagePeek";

type Workspace = { knowledgeBaseId: string; decisions: DreamPointCandidate[]; described: DreamPointCandidate[]; collection: DreamCollection };
const emptyCollection: DreamCollection = { favorites: [], insights: [] };
type Preparation = { point: DreamPointCandidate; environment?: DreamEnvironment; initial?: DreamPointInput; previousRunId?: string; nonce: number; correcting?: boolean };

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
  const [deleteTarget, setDeleteTarget] = useState<DeletableDream>();
  const [preparePeek, setPreparePeek] = useState<string>();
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
    const dream = (event: Event) => {
      const payload = eventData<{ id?: string; knowledgeBaseId?: string; deleted?: boolean }>(event);
      if (!payload || payload.knowledgeBaseId !== knowledgeBaseId) return;
      const deleted = payload.deleted ? payload.id : undefined;
      if (deleted) setDeletedRuns(current => current.includes(deleted) ? current : [...current, deleted]);
      update();
    };
    events.addEventListener("dream", dream);
    // 另一台设备完成或删除的梦，会随内容变化一起到达。
    events.addEventListener("library", event => {
      const payload = eventData<{ knowledgeBaseId?: string; part?: string }>(event);
      if (payload?.knowledgeBaseId === knowledgeBaseId && payload.part === "dreams") update();
    });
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
  // 离开这一页，删除确认纸跟着收起（等于取消），原始依据的浮层也收起。
  useEffect(() => { setError(""); setDeleteTarget(undefined); setPreparePeek(undefined); }, [path]);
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
    const proposed = { ...description, scenario: fork && forkScenario(fork.scenario ?? "") };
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
      ...pointInput(current), reviewFocus: node ? focusHint(node) : undefined,
    }, current.id, correcting);
  }
  function forkFrom(current: DreamRun, node: PathNode) {
    setFork({ title: tr("如果在「${label}」再选一次", { label: node.label }), sourceRunId: current.id, date: node.date ?? (node.year ? String(node.year) : undefined),
      scenario: node.text });
    setEntry("");
    navigate("/dreams/describe");
  }

  // 操作没成的话原样说，服务器写明了原因；读不出来、或者只是没刷新成，给一句手记口气的话。
  const listed = ["", "points", "insights"].includes(path);
  const alert = error
    || (listed && (history.error || data.error || candidates.error) ? tr("这一页暂时读不出来，请刷新重试。")
      : listed && (history.refreshError || data.refreshError || candidates.refreshError) ? tr("刚才没能刷新知识库，下面仍是上次打开的内容。")
      : undefined);
  const talk = alert?.includes("更适合聊聊") && <button type="button" className="lk" onClick={() => openContextAgent({ mode: "read", attachedContext: preparation ? {
      topicId: `dream-point-${pointKey(preparation.point.source)}`, title: preparation.point.title,
      currentUnderstanding: preparation.point.notes?.situation ?? preparation.point.title,
      reason: "用户想聊聊这个时刻的经历和感受。",
    } : undefined })}>{tr("聊聊这段")}</button>;
  // 列表页的提示排在正文最上面。表单页的被表单铺满，提示要放进表单里（见 DescribeDream、PrepareDream 的操作按钮上方），否则会被盖住。
  const alertLine = alert ? <p className="book-note" role="alert">{tr(alert)}
    <button type="button" className="lk" onClick={() => { setError(""); update(); }}>{tr("刷新")}</button>{talk}</p> : null;
  const formFailure: Failure | undefined = alert ? { message: tr(alert), action: talk } : undefined;

  // 删除之前先出一张确认纸。在梦自己的页面上删掉了，就翻回梦境的目录。
  const deleteSheet = deleteTarget ? <DreamDeleteSheet run={deleteTarget} onClose={() => setDeleteTarget(undefined)} onConfirm={async () => {
    await api(`/api/dreams/${deleteTarget.id}${query}`, { method: "DELETE" });
    update();
    if (deleteTarget.id === runId) go("/dreams");
  }} /> : undefined;

  let content;
  if (path === "points") content = <DreamPoints key={location.search} points={points} described={known?.described ?? []} runs={runs} fresh={fresh}
    discovering={discovering} discovery={discovery} choose={prepare} describe={() => navigate("/dreams/describe")} discover={discover}
    preferences={preferences} loading={(data.loading && !known) || (candidates.loading && !candidates.data)}
    alert={alertLine} initialTab={new URLSearchParams(location.search).get("tab") ?? undefined} />;
  else if (path === "describe") content = <DescribeDream initial={fork?.title ?? entry} initialDate={fork?.date} scenario={fork?.scenario} busy={busy} save={saveDescription} failure={formFailure} />;
  else if (path === "prepare") content = preparation ? loadingPoint ? <DreamPageFrame page="dprep"><p className="book-note" role="status">{tr("正在查看入梦环境…")}</p></DreamPageFrame> :
    <PrepareDream key={preparation.nonce} {...preparation} busy={busy} start={start} inspect={inspect} failure={formFailure} cancel={() => navigate("/dreams/points")}
      // 从入梦点目录进来才有这几件事；再梦一次、补充核对时手上不是一个目录里的点。
      tools={preparation.initial || preparation.correcting ? undefined : <PointTools point={preparation.point} preference={preferences[pointKey(preparation.point.source)]} busy={busy}
        prefer={(key, preference) => void act(() => post("/api/dreams/points/preference" + query, { key, preference }), preference === "ignored" ? () => navigate("/dreams/points") : undefined)} peek={setPreparePeek} />}
      overlay={preparePeek ? <PagePeek pageId={preparePeek} returnTo={{ returnTo: "/dreams/points", returnLabel: tr("返回入梦点") }} onClose={() => setPreparePeek(undefined)} /> : undefined}
      recommend={async (point, signal) => (await api<{ suggestions: string[] }>("/api/dreams/suggestions", {
        method: "POST", body: JSON.stringify({ knowledgeBaseId, point }), signal,
      })).suggestions} /> :
    <DreamPageFrame page="dprep"><div className="dempty"><b>{tr("先选择一个入梦点")}</b>
      <button type="button" className="btn" onClick={() => navigate("/dreams/points")}>{tr("浏览入梦点")}</button></div></DreamPageFrame>;
  else if (path === "insights") content = <Insights collection={collection} alert={alertLine} navigate={navigate} />;
  else if (run) content = dreamActive(run) || mode === "progress" || !run.report ? <DreamProgress run={run} busy={busy} alert={alertLine}
    cancel={() => void act(() => post(`/api/dreams/${run.id}/cancel${query}`))}
    resume={() => void act(() => post(`/api/dreams/${run.id}/resume${query}`))} again={() => rerun(run)} navigate={navigate}
    remove={() => setDeleteTarget(run)} overlay={deleteSheet} /> :
    <DreamDetail key={run.id} run={run} previous={previousAvailable && !previous.error && previous.data?.id === run.previousRunId ? previous.data : undefined}
      previousMissing={!!history.data && !previousAvailable} collection={collection} busy={busy} alert={alertLine}
      favorite={() => void act(() => post(`/api/dreams/${run.id}/favorite${query}`, { on: !collection.favorites.includes(run.id) }))}
      rerun={() => rerun(run)} save={key => void act(() => post(`/api/dreams/${run.id}/insights${query}`, { key }))}
      correct={node => rerun(run, node, true)} fork={node => forkFrom(run, node)} remove={() => setDeleteTarget(run)} sheet={deleteSheet} />;
  else if (path) content = detail.error ? <DreamPageFrame page={mode === "progress" ? "dprog" : "ddetail"}><div className="dempty"><b>{tr("无法打开这个梦境")}</b><p>{tr(detail.error)}</p>
    <button type="button" className="btn" onClick={() => navigate("/dreams")}>{tr("返回梦境")}</button></div></DreamPageFrame>
    : <DreamPageFrame page={mode === "progress" ? "dprog" : "ddetail"}><p className="book-note" role="status">{tr("正在打开梦境…")}</p></DreamPageFrame>;
  else content = <DreamHome runs={runs} points={points} collection={collection} preferences={preferences} filter={filter} setFilter={setFilter}
    entry={entry} setEntry={setEntry} busy={busy} loading={history.loading && !runs.length} alert={alertLine} prepare={prepare} navigate={navigate} overlay={deleteSheet} />;

  return <>
    {content}
    <PageAgentContext context={{ scope: tr("梦境"), title: run ? dreamTitle(run) : tr("聊聊另一个选择"), summary: run?.report?.summary,
      defaultMode: "read", suggestions: [tr("这段推演用了哪些依据？"), tr("我想补充当时的处境。")] }} />
  </>;
}

function DreamPageFrame({ page, children }: { page: "dprep" | "ddetail" | "dprog"; children?: React.ReactNode }) {
  return <BookPage page={page}><div className="wr">{children}</div></BookPage>;
}

type HomeProps = {
  runs: DreamRunListItem[]; points: DreamPointCandidate[]; collection: DreamCollection;
  preferences: NonNullable<DreamCollection["pointPreferences"]>; filter: "all" | "live" | "done" | "star"; setFilter: (value: "all" | "live" | "done" | "star") => void;
  entry: string; setEntry: (value: string) => void; busy: boolean; loading: boolean; alert?: React.ReactNode;
  prepare: (point: DreamPointCandidate) => void; navigate: (to: string) => void; overlay?: React.ReactNode;
};

/** 梦境的入口是一页可以写的纸：上面写下想重新选择的时刻，下面是做过的梦，一行一个。 */
function DreamHome({ runs, points, collection, preferences, filter, setFilter, entry, setEntry, busy, loading, alert, prepare, navigate, overlay }: HomeProps) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const [listRoot, listCols, pager] = useColumnPager(filter);
  const shown = runs.filter(item => filter === "all" || filter === "live" && dreamActive(item) || filter === "done" && dreamFinished(item) || filter === "star" && collection.favorites.includes(item.id));
  const suggestions = points.filter(point => preferences[pointKey(point.source)] !== "ignored").slice(0, 3);
  const tally = { all: runs.length, live: runs.filter(dreamActive).length, done: runs.filter(dreamFinished).length, star: runs.filter(item => collection.favorites.includes(item.id)).length };
  const dreams: CatalogGroup = { key: filter, entries: shown.map((item): CatalogEntry => ({
    key: item.id, label: dreamTitle(item), pick: () => navigate(`/dreams/${item.id}${dreamActive(item) ? "/progress" : ""}`),
    meta: cardStatus(item, t), note: (dreamActive(item) && item.updates?.at(-1)?.text) || item.point.decisionAt.earliest,
  })) };
  // 一个梦都没有时留一句指引；筛选后为空只是一行小字（设计稿如此）。
  const empty = loading ? <p className="book-note" role="status">{t("正在打开梦境…")}</p>
    : filter === "all" ? <div className="dempty">{t("还没有梦")}<p>{t("选一个入梦点，第一个梦会出现在这里。")}</p></div>
    : <p className="pencil-note dempty-line">{t(filter === "star" ? "还没有收藏的梦" : "这个分类下还没有梦。")}</p>;
  return <BookPage page="dream" title={t("今晚，在哪里入梦？")} sub={t("描述一个你想重新选择的时刻，或者从人生阶段里挑一个。")} pager={pager}
    tools={<>
      <button type="button" data-to="/dreams/points" onClick={() => navigate("/dreams/points")}>{t("入梦点")}</button>
      <button type="button" data-to="/dreams/insights" onClick={() => navigate("/dreams/insights")}>{t("已收藏的洞察 ${count}", { count: collection.insights.length })}</button>
      <button type="button" data-to="/predict-self" onClick={() => navigate("/predict-self")}>{t("看见未来 ›")}</button>
    </>} overlay={overlay}>
    <div className="wr has-fold dream-home">
      {alert}
      <form className="ask" onSubmit={event => { event.preventDefault(); if (entry.trim()) navigate("/dreams/describe"); }}>
        <input aria-label={t("描述入梦点")} placeholder={t("例如：如果当年我选了另一个专业……")} value={entry} maxLength={300} onChange={event => setEntry(event.target.value)} />
        <button className="btn red" disabled={!entry.trim() || busy}>{t("描述并入梦")}</button>
      </form>
      <p className="pencil-note ask-note">{suggestions.length ? t("或从人生阶段里挑") : t("可以从这样的假如说起")}</p>
      <div className="flt">
        {suggestions.length ? suggestions.map(point => <button type="button" key={pointKey(point.source)} className="chip" onClick={() => prepare(point)}>
          {demo.title(point.title)} <small>{point.suggestedDecisionAt?.earliest.slice(0, 7)}</small></button>) :
          [t("如果大学选了另一个专业"), t("如果毕业时没有留在这座城市"), t("如果当年接受了那个 offer")].map(text =>
            <button type="button" key={text} className="chip" onClick={() => { setEntry(text); document.querySelector<HTMLInputElement>(".ask input")?.focus(); }}>{text}</button>)}
        <button type="button" className="lk sm" onClick={() => navigate("/dreams/points")}>{t("全部入梦点 · 重新发现 ›")}</button>
      </div>
      <div className="lh2"><span className="h2">{t("我的梦境")} <small>{t("${count} 个梦", { count: runs.length })}</small></span></div>
      <div className="fold" role="group" aria-label={t("梦境筛选")}>
        {([["all", "全部"], ["live", "做梦中"], ["done", "已醒来"], ["star", "已收藏"]] as const).map(([key, label]) =>
          <button type="button" key={key} className={filter === key ? "on" : ""} aria-pressed={filter === key} onClick={() => setFilter(key)}>{t(label)}<small>{tally[key] || ""}</small></button>)}
      </div>
      <ChapterCatalog label={t("我的梦境")} pager={[listRoot, listCols, pager]} groups={[dreams]} empty={empty} />
    </div>
  </BookPage>;
}

function cardStatus(item: DreamRunListItem, t: (key: string, params?: Record<string, string | number>) => string): string {
  const base = item.status === "ready" && item.verification === "unreviewed" ? t("未核对的梦")
    : item.status === "partial" && item.resumable ? t("核对未完成") : t(dreamStatuses[item.status]);
  return base + (dreamActive(item) && item.progress ? t(" · ${finished}/${total} 条", { finished: item.progress.finished, total: item.progress.total }) : "");
}

/** 从梦里带回来的洞察，一条一行；点一行翻回它来的那个梦。来源梦境已经删了的，只留这句话。 */
function Insights({ collection, alert, navigate }: { collection: DreamCollection; alert?: React.ReactNode; navigate: (to: string) => void }) {
  const { t } = useI18n();
  const [listRoot, listCols, pager] = useColumnPager(collection.insights.length);
  return <BookPage page="dins" title={t("从梦境带回的洞察")} sub={t("已收藏的洞察")} pager={pager}>
    <div className="wr">
      {alert}
      <ChapterCatalog label={t("已收藏的洞察")} pager={[listRoot, listCols, pager]} className="insights-catalog"
        groups={[{ key: "insights", entries: collection.insights.map(item => ({
          key: item.runId + item.key + item.savedAt, label: item.text, meta: dreamDay(item.savedAt),
          note: item.sourceDeleted ? t("来源梦境已删除") : undefined,
          pick: item.sourceDeleted ? undefined : () => navigate(`/dreams/${item.runId}`),
        })) }]}
        empty={<div className="dempty"><b>{t("还没有收藏的洞察")}</b><p>{t("梦醒之后，想留下的那几句可以收进这里。")}</p></div>} />
    </div>
  </BookPage>;
}
