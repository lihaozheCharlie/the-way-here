import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import type { LetterLens, LetterViewItem, LettersView, LifeMapView, ReasoningLens, WikiPage, WikiRun } from "@the-way-here/shared";
import { BookPage, PagerMore } from "../../shared/book/BookPage";
import { useColumnPager } from "../../shared/book/paging";
import { documentHeadingPrefix, MarkdownBody } from "../../shared/markdown";
import { apiPageHref } from "../../shared/routing";
import { editableMarkdownDocument } from "../../shared/document-model";
import { useApi } from "../../shared/use-api";
import { tr, uiDateLocale, useDemoLabels, useI18n } from "../../shared/i18n";
import { PageAgentContext } from "../desktop/InspectorContext";
import { letterRunVersions, openContextAgent, type AgentContext } from "../collaboration/model";
import { BookLetterComposer, lensInitial, lensSurname, type LetterRequest, type LetterRequestStage } from "./BookLetterComposer";

const REQUEST_LABEL = "主动写一封 · ";

export function letterRequestContext(request: LetterRequest): AgentContext {
  return {
    scope: tr("近况回信 · 主动写信"),
    title: request.stage?.title || tr("主动写信"),
    pageId: request.stage?.pageId,
    summary: request.stage?.summary || tr("以这次指定的经历为起点，核对相关页面和原始材料。"),
    suggestions: [],
  };
}

function stageIntent(request: LetterRequest): string {
  const page = request.stage!.pageId ? tr("页面 ${id}", { id: request.stage!.pageId! }) : "";
  const detail = [request.stage!.range, page].filter(Boolean).join("，");
  const wrapped = detail ? `（${detail}）` : "";
  return tr("经历：${title}${wrapped}", { title: request.stage!.title, wrapped });
}

function lensLine(lens: { name: string; attention?: string }): string {
  const note = lens.attention ? `（${lens.attention}）` : "";
  return tr("视角：${name}${note}", { name: lens.name, note });
}

export function requestPrompt(request: LetterRequest): { prompt: string; label: string } {
  const related = request.stage?.related;
  const groups: Array<[string, NonNullable<LetterRequestStage["related"]>["events"]]> = related ? [
    [tr("关联事件"), related.events],
    [tr("关联人物"), related.people],
    [tr("关联地点"), related.places],
    [tr("关联现实系统"), related.systems],
  ] : [];
  const startingPoints = groups.filter(([, pages]) => pages.length).map(([label, pages]) => `- ${label}：${pages.map(page => `${page.title} [${page.id}]`).join("；")}`).join("\n");
  const intent = request.description
    ? tr("经历：${description}\n经历或时间不明确时先澄清。", { description: request.description })
    : stageIntent(request);
  return {
    label: request.stage?.title || request.description?.slice(0, 24) || tr("自由描述"),
    prompt: [
      tr("读取并执行 build-companion-reflection，为这段经历写一封近况回信，保存到当前知识库。"),
      intent,
      request.lens ? lensLine(request.lens) : "",
      request.focus ? tr("关注点：${focus}", { focus: request.focus }) : "",
      startingPoints ? tr("检索起点（需追溯原始来源）：\n${startingPoints}", { startingPoints }) : "",
    ].filter(Boolean).join("\n"),
  };
}

export function perspectiveLetterRequest(letter: LetterViewItem, lens: ReasoningLens): { prompt: string; context: AgentContext } {
  const sources = [...new Set([...(letter.evidenceSources || []), ...letter.page.sources].filter(source => source && source !== "wiki synthesis"))];
  const period = [letter.evidenceFrom, letter.evidenceTo].filter(Boolean).join(tr(" 至 ")) || letter.letterDate;
  const clues = [
    tr("材料时间：${period}", { period }),
    sources.length ? tr("原始来源线索：${sources}", { sources: sources.join("；") }) : tr("原始来源线索：请按材料时间和主题检索，无法定位到具体原始材料时停止。"),
    letter.themes.length ? tr("主题检索线索：${themes}", { themes: letter.themes.map(theme => theme.title).join("；") }) : "",
  ].filter(Boolean).join("\n");
  return {
    context: { scope: tr("近况回信 · 独立人物视角"), title: tr("从原始材料写信"), summary: clues, suggestions: [] },
    prompt: tr("读取并执行 build-companion-reflection 的「独立人物视角版本」，用「${displayName}」的视角从原始材料写一封近况回信。\n人物文件：${relativePath}\n${clues}\n只返回回信正文和依据，由系统保存。", { displayName: lens.displayName, relativePath: lens.relativePath, clues }),
  };
}

type Version = { id: string; label: string; lensName: string; markdown: string; createdAt: string; runId: string };

export function Letters({ revision }: { revision: number }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const [params, setParams] = useSearchParams();
  const [menu, setMenu] = useState<null | "hist" | "lens">(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [moreThemes, setMoreThemes] = useState(false);
  const letters = useApi<LettersView>("/api/views/letters", revision);
  const { data: lenses, error: lensesError, refreshError: lensesRefreshError } = useApi<ReasoningLens[]>("/api/lenses", revision);
  const { data: lifeMap } = useApi<LifeMapView>("/api/views/life-map", revision);
  const { data: runList, error: runsError, refreshError: runsRefreshError } = useApi<WikiRun[]>("/api/runs", revision);

  const view = params.get("view") === "theme" ? "theme" : "chron";
  const year = params.get("year") || "";
  const threadId = params.get("thread") || "";

  useEffect(() => {
    if (!menu) return;
    const dismiss = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest(".menu") && !target?.closest(".trg")) setMenu(null);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [menu]);

  const data = letters.data;
  const selectedThread = data?.threads.find((item) => item.id === threadId);
  const filtered = (data?.letters || [])
    .filter((letter) => (view === "chron" ? year === "" || letter.letterDate.startsWith(year) : threadId === "" || selectedThread?.letters.includes(letter.page.id)))
    .sort((a, b) => b.letterDate.localeCompare(a.letterDate));
  const selectedId = params.get("letter");
  const selected = filtered.find((letter) => letter.page.id === selectedId) || filtered[0];

  const generatedVersions = selected ? letterRunVersions(runList || [], selected.page.id) : [];
  const versions: Version[] = selected
    ? [{ id: "original", label: t("原始回信"), lensName: "", markdown: "", createdAt: selected.letterDate, runId: "" }, ...generatedVersions.map((version) => ({ id: version.id, label: version.label, lensName: version.lensName, markdown: version.markdown, createdAt: version.createdAt, runId: version.runId }))]
    : [];
  const latestVersion = versions.at(-1);
  const requestedVersionId = params.get("version");
  const activeVersion = versions.find((version) => version.id === requestedVersionId) || latestVersion;
  const historical = Boolean(activeVersion && latestVersion && activeVersion.id !== latestVersion.id);
  const activeLens: LetterLens | undefined = activeVersion && activeVersion.id !== "original"
    ? { id: lenses?.find((lens) => lens.displayName === activeVersion.lensName)?.id, name: activeVersion.lensName }
    : selected?.lens;
  const activeLensName = activeLens?.id ? lenses?.find((lens) => lens.id === activeLens.id)?.displayName : activeLens?.name;
  const knownLens = Boolean(activeLensName);

  const originalBody = useApi<WikiPage>(selected && (!activeVersion || activeVersion.id === "original") ? apiPageHref(selected.page.id) : "", revision);
  // 信的标题已经写在信纸上了；正文读服务端转好的版本，「依据」里的双链才是能点回记录的链接。
  const bodyMarkdown = activeVersion && activeVersion.id !== "original"
    ? activeVersion.markdown
    : originalBody.data
      ? editableMarkdownDocument(demo.englishDocument(originalBody.data.relativePath, originalBody.data.markdown, originalBody.data.outgoingLinks) ?? originalBody.data.renderedMarkdown, true).body
      : "";
  const [bodyRoot, bodyCols, pager] = useColumnPager(`${selected?.page.id}:${activeVersion?.id}`);
  // 没有可用的视角清单时，只能看不能重读；有清单才打开菜单。
  const canReread = Boolean(lenses?.length);

  const requestedRuns = (runList || []).filter(run => run.sourceModule === "近况回信" && run.displayPrompt?.startsWith(REQUEST_LABEL));
  const pendingRequests = requestedRuns.filter(run => !["completed", "failed", "interrupted"].includes(run.status));
  const requestedPaths = new Set(requestedRuns.filter(run => run.status === "completed").flatMap(run => run.changes?.filter(change => change.kind !== "deleted" && change.path.endsWith(".md")).map(change => change.path.replaceAll("\\", "/")) || []));
  const wasRequested = (letter: LetterViewItem) => [...requestedPaths].some(path => path.endsWith(letter.page.relativePath.replaceAll("\\", "/")) || path.endsWith(letter.page.id.replaceAll("\\", "/")));

  function setParamsState(update: (current: URLSearchParams) => URLSearchParams) { setParams(update); }
  function selectLetter(id: string) {
    setParamsState((current) => { const next = new URLSearchParams(current); next.set("letter", id); next.delete("version"); return next; });
    setMenu(null); setMoreThemes(false);
  }
  function switchView(next: "chron" | "theme") {
    setParamsState((current) => { const nextParams = new URLSearchParams(current); nextParams.set("view", next); nextParams.delete("year"); nextParams.delete("thread"); nextParams.delete("letter"); nextParams.delete("version"); return nextParams; });
  }
  function pickFilter(value: string) {
    setParamsState((current) => {
      const next = new URLSearchParams(current);
      if (view === "chron") { if (value) next.set("year", value); else next.delete("year"); }
      else { if (value) next.set("thread", value); else next.delete("thread"); }
      next.delete("letter"); next.delete("version");
      return next;
    });
  }
  function selectVersion(id: string) {
    setParamsState((current) => { const next = new URLSearchParams(current); if (latestVersion && id === latestVersion.id) next.delete("version"); else next.set("version", id); return next; });
    setMenu(null);
  }
  function rereadWith(lens: ReasoningLens) {
    if (!selected) return;
    setMenu(null);
    const request = perspectiveLetterRequest(selected, lens);
    setParamsState((current) => { const next = new URLSearchParams(current); next.delete("version"); return next; });
    openContextAgent({ mode: "read", contextOverride: request.context, outputTarget: { kind: "letter-version", pageId: selected.page.id, lensId: lens.id, lensName: lens.displayName, label: tr("${name}视角回信", { name: lens.displayName }) }, prompt: request.prompt });
  }
  function handleCompose(request: LetterRequest) {
    const { prompt, label } = requestPrompt(request);
    setComposerOpen(false);
    openContextAgent({ prompt, displayPrompt: `${REQUEST_LABEL}${label}`, mode: "write", lockMode: true, autoSubmit: true, contextOverride: letterRequestContext(request) });
  }

  const years = data?.years || [];
  const threads = data?.threads || [];
  const filters: Array<{ value: string; label: string; count: number }> = view === "chron"
    ? [{ value: "", label: t("全部年份"), count: data?.letters.length || 0 }, ...[...years].sort().reverse().map((item) => ({ value: item, label: t("${year} 年", { year: item }), count: (data?.letters || []).filter((letter) => letter.letterDate.startsWith(item)).length }))]
    : [{ value: "", label: t("全部主题"), count: data?.letters.length || 0 }, ...threads.map((item) => ({ value: item.id, label: demo.title(item.title), count: item.letters.length }))];

  const signature = knownLens ? tr("—— ${name}", { name: lensSurname(tr(activeLensName!)) }) : t("—— 一位朋友");
  const lensShort = (lens: LetterLens): string => {
    const name = lens.id ? lenses?.find((item) => item.id === lens.id)?.displayName || lens.name : lens.name;
    return name ? lensSurname(tr(name)) : t("默认视角");
  };

  let letterSheet: ReactNode = null;
  if (selected && activeVersion) {
    const provenance = <>
      <span>{t("写于 ")}<time dateTime={selected.letterDate.slice(0, 10)}>{selected.letterDate.slice(0, 10)}</time></span>
      {selected.evidenceFrom ? <span>{t("依据 ${from}${to} 的材料", { from: selected.evidenceFrom, to: selected.evidenceTo && selected.evidenceTo !== selected.evidenceFrom ? t(" 至 ${to}", { to: selected.evidenceTo }) : "" })}</span> : null}
      <span>
        {selected.themes.slice(0, 2).map((theme) => <span key={theme.id} className="chip">{demo.title(theme.title)}</span>)}
        {selected.themes.length > 2 ? <button type="button" className="chip" aria-expanded={moreThemes} onClick={() => setMoreThemes((value) => !value)}>+{selected.themes.length - 2}</button> : null}
        {moreThemes ? selected.themes.slice(2).map((theme) => <span key={theme.id} className="chip">{demo.title(theme.title)}</span>) : null}
      </span>
    </>;
    letterSheet = <div className="dcol">
      <div className="acts">
        {versions.length > 1 ? <button type="button" className="trg" aria-haspopup="menu" aria-expanded={menu === "hist"} onClick={() => setMenu(menu === "hist" ? null : "hist")}>{t("历史版本 · ${count}", { count: versions.length - 1 })} ▾</button> : null}
        <button type="button" className="trg" aria-haspopup="menu" aria-expanded={menu === "lens"} aria-disabled={canReread ? undefined : "true"} onClick={() => { if (canReread) setMenu(menu === "lens" ? null : "lens"); }}>
          <span className="av">{knownLens ? lensInitial(tr(activeLensName!)) : "✦"}</span>{knownLens ? tr("${name}视角", { name: lensSurname(tr(activeLensName!)) }) : t("默认视角")} ▾
        </button>
        {menu === "hist" ? <div className="menu" role="menu" aria-label={t("这封信的历史版本")}>
          <div className="pencil-note">{t("这封信的历史版本")}</div>
          {[...versions].reverse().map((version) => <button key={version.id} type="button" role="menuitemradio" aria-checked={version.id === activeVersion.id} className={`mi${version.id === activeVersion.id ? " on" : ""}`} onClick={() => selectVersion(version.id)}>
            <span><b>{version.label}</b><small>{version.id === activeVersion.id ? `${t("当前查看 · ")}` : ""}{version.id === "original" ? t("最初写于 ") : t("生成于 ")}{formatVersionDate(version.createdAt, version.id === "original")}</small></span>
          </button>)}
        </div> : null}
        {menu === "lens" ? <LensMenu lenses={lenses || []} currentName={knownLens ? tr(activeLensName!) : ""} onPick={rereadWith} /> : null}
      </div>
      <div className="pv">{provenance}</div>
      {historical ? <div className="bnr" role="status">{t("你正在查看历史版本")} <button type="button" className="lk" onClick={() => selectVersion(latestVersion!.id)}>{t("回到最新版本")}</button></div> : null}
      {!historical && pendingRequests.some((run) => run.outputTarget?.kind === "letter-version" && run.outputTarget.pageId === selected.page.id) ? <div className="bnr" role="status">{t("正在从原始材料重新写信……")}</div> : null}
      <h3 className="lh">{demo.heading(selected.page.relativePath, selected.page.excerpt) || demo.title(selected.page.title)}</h3>
      <div className="pgs g2 letters-body" ref={bodyRoot}><div className="cols lp" ref={bodyCols}>
        {bodyMarkdown
          ? <MarkdownBody headingPrefix={activeVersion.id === "original" ? documentHeadingPrefix(selected.page.id) : undefined}>{bodyMarkdown}</MarkdownBody>
          : <p className="book-note" role="status">{t("正在打开这封信…")}</p>}
        {bodyMarkdown ? <div className="sg">{signature}</div> : null}
      </div></div>
      <PagerMore pager={pager} className="g2" />
      {activeVersion.id !== "original" ? <button type="button" className="lk gl" onClick={() => openContextAgent({ runId: activeVersion.runId })}>{t("查看生成对话")} ›</button> : null}
    </div>;
  }

  return <>
    <BookPage page="letters" title={t("近况回信")} sub={t("从过去的记录回望此刻，让当时的经历与现在重新发生联系。")} pager={selected && activeVersion ? pager : undefined}
      overlay={composerOpen ? <BookLetterComposer stages={lifeMap?.stages ?? []} lenses={lenses || []} onClose={() => setComposerOpen(false)} onSubmit={handleCompose} /> : undefined}
      tools={<>
        <button type="button" onClick={() => setComposerOpen(true)}>{t("＋ 主动写一封")}</button>
        <span>{t("${count} 封回信", { count: data?.letters.length || 0 })}</span>
      </>}>
      <div className="wr letters-page">
        {letters.error ? <p className="book-note" role="alert">{t("回信暂时无法读取，请刷新重试。")}</p> : null}
        {(runsError || runsRefreshError || lensesError || lensesRefreshError) ? <p className="book-note" role="status">{t("历史版本或视角暂时无法读取，当前显示原始回信。")}</p> : null}
        <div className="lv2">
          <div className="lt sm" role="group" aria-label={t("回信阅读方式")}>
            <button type="button" className={view === "chron" ? "on" : ""} aria-pressed={view === "chron"} onClick={() => switchView("chron")}>{t("按时间阅读")}</button>
            <button type="button" className={view === "theme" ? "on" : ""} aria-pressed={view === "theme"} onClick={() => switchView("theme")}>{t("沿主题追踪")}</button>
          </div>
          <span className="pencil-note">{t("按写信时间从新到旧排列")}</span>
        </div>
        <div className="flt" role="group" aria-label={view === "chron" ? t("按写信年份筛选") : t("按回信主题筛选")}>
          {filters.map((filter) => <button key={filter.value || "all"} type="button" className={`chip${(view === "chron" ? year : threadId) === filter.value ? " on" : ""}`} aria-pressed={(view === "chron" ? year : threadId) === filter.value} onClick={() => pickFilter(filter.value)}>{filter.label} {filter.count}</button>)}
        </div>
        <div className="lcol">
          {pendingRequests.map((run) => <button key={run.id} type="button" className="li pend" onClick={() => openContextAgent({ runId: run.id })}>
            <b>{t("正在写信：${title}", { title: run.displayPrompt?.slice(REQUEST_LABEL.length) ?? "" })}</b><small>{t("稍等片刻，写好后会出现在这里")}</small>
          </button>)}
          {filtered.map((letter) => <button key={letter.page.id} type="button" className={`li${selected?.page.id === letter.page.id ? " on" : ""}`} onClick={() => selectLetter(letter.page.id)}>
            <b>{demo.heading(letter.page.relativePath, letter.page.excerpt) || demo.title(letter.page.title)}</b>
            <small>{letter.letterDate} · {letter.lens ? t("${name}视角", { name: lensShort(letter.lens) }) : t("默认视角")}{wasRequested(letter) ? <span className="rq">{t("由你请求")}</span> : null}</small>
          </button>)}
          {!filtered.length ? <div className="pencil-note letters-empty" role={letters.loading ? "status" : undefined}>{letters.loading ? t("正在读取…") : t("当前范围暂无回信，可以切换筛选查看。")}</div> : null}
        </div>
        {letterSheet || <div className="dcol"><p className="book-note">{t("当前范围暂无回信，可以切换筛选查看。")}</p></div>}
      </div>
    </BookPage>
    <PageAgentContext context={{
      scope: view === "theme" ? t("近况回信 · ${theme}", { theme: selectedThread ? demo.title(selectedThread.title) : t("全部主题") }) : t("近况回信 · ${range}", { range: year || t("全部年份") }),
      title: selected ? (demo.heading(selected.page.relativePath, selected.page.excerpt) || demo.title(selected.page.title)) : t("近况回信"),
      pageId: selected?.page.id,
      summary: selected ? demo.excerpt(selected.page.relativePath, selected.page.excerpt) : t("从过去的记录回望此刻，让当时的经历与现在重新发生联系。"),
      defaultMode: "write",
      suggestions: [selected ? t("根据更多原始证据重新写这封回信，保留朋友式回应，不做绩效复盘。") : t("请先帮我选择最值得回看的一个时间切片，再写回信。")],
    }} />
  </>;
}

export function LensMenu({ lenses, currentName, onPick }: { lenses: ReasoningLens[]; currentName: string; onPick: (lens: ReasoningLens) => void }) {
  const { t } = useI18n();
  return <div className="menu" role="menu" aria-label={t("选择重读视角")}>
    <div className="pencil-note">{currentName ? t("当前视角：${name}", { name: currentName }) : t("这封信没有记录视角")}</div>
    <p className="mh">{currentName ? t("换一个视角，会从原始材料重新写一封，原信保留。") : t("选一个视角，会从原始材料重新写一封，原信保留。")}</p>
    {lenses.map((lens) => { const name = tr(lens.displayName); return <button key={lens.id} type="button" role="menuitem" disabled={name === currentName} className="mi" onClick={() => onPick(lens)}>
      <span className="av">{lensInitial(name)}</span><span><b>{name}{name === currentName ? t("　当前") : ""}</b><small>{tr(lens.attention).split(/[。；;.]/)[0]?.replace(/。$/, "")}</small></span>
    </button>; })}
  </div>;
}

function formatVersionDate(value: string, dateOnly: boolean): string {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return value;
  return date.toLocaleString(uiDateLocale(), dateOnly ? { year: "numeric", month: "long", day: "numeric" } : { year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
}
