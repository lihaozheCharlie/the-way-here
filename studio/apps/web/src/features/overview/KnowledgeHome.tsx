import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import type { DreamCollection, KnowledgeOverviewView, OverviewDimension, OverviewItem, OverviewStage, VaultInfo } from "@the-way-here/shared";
import { useApi } from "../../shared/use-api";
import { Empty, Loading } from "../../shared/ui";
import { useDismissLayer } from "../../shared/use-dismiss-layer";
import { isDemoLibrary, useActiveLibraryId, useDemoLabels, useI18n } from "../../shared/i18n";
import { PageAgentContext } from "../desktop/InspectorContext";
import { companionshipDays } from "./companionship";
import {
  OVERVIEW_DENSITIES,
  OVERVIEW_DIMENSIONS,
  overviewDensityCounts,
  selectOverview,
  type OverviewDensity,
  type OverviewDimensionFilter,
} from "./overview-filter";
import { layoutOverview, overviewBubbleLines, OVERVIEW_HEIGHT, OVERVIEW_WIDTH, type OverviewLayout } from "./overview-layout";
import { OverviewSheet, type MapGroup, type SheetEntry, type SheetFeedback } from "./OverviewSheet";

const KIND_LABEL: Record<OverviewItem["kind"], string> = {
  line: "主线", event: "经历", cycle: "反复循环", system: "现实系统", model: "思维模型", people: "人与关系", ask: "我拿不准",
};
const DIMENSION_LABEL: Record<OverviewDimension, string> = {
  line: "主线与经历", cycle: "反复出现", system: "现实系统", model: "想法与做法", people: "身边的人", ask: "我拿不准",
};

function MapIcon({ size = 15 }: { size?: number }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2Z" /><path d="M9 4v14M15 6v14" />
  </svg>;
}

function englishShortLabel(title: string): string {
  let value = title.trim();
  if (value.includes(":")) value = value.split(":").slice(1).join(":").trim() || value;
  const fromTo = /^from\s/i.test(value) ? value.match(/^from\s+.+?\s+to\s+(.+)$/i) : null;
  if (fromTo) value = fromTo[1]!.trim();
  if (value.includes(",")) value = value.split(",")[0]!.trim();
  const words = value.split(/\s+/).filter(Boolean);
  let short = words.slice(0, 3).join(" ");
  if (short.length > 18) short = words.slice(0, 2).join(" ");
  if (short.length > 18) short = words[0] || "";
  return short.replace(/^from\s+/i, "").replace(/[.,;:!?]+$/, "");
}

function useRoadScale(enabled: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: OVERVIEW_WIDTH, height: OVERVIEW_HEIGHT });
  useEffect(() => {
    if (!enabled) return;
    const node = ref.current;
    if (!node) return;
    const measure = () => {
      const rect = node.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 40) setSize({ width: rect.width, height: rect.height });
    };
    measure();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(measure);
      observer.observe(node);
      return () => observer.disconnect();
    }
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [enabled]);
  const scale = Math.min(size.width / OVERVIEW_WIDTH, size.height / OVERVIEW_HEIGHT);
  return { ref, scale: Math.min(1.15, Math.max(0.25, scale)) };
}

type PeekState = { itemId: string; left: number; top: number; bottom: number; width: number };

export function KnowledgeHome({ revision }: { revision: number }) {
  const { t, locale } = useI18n();
  const demo = useDemoLabels();
  const libraryId = useActiveLibraryId();
  const { data: vault } = useApi<VaultInfo>("/api/vault", revision);
  const { data: overview, loading, error, refreshError } = useApi<KnowledgeOverviewView>("/api/views/overview", revision);
  const { data: dreams } = useApi<{ knowledgeBaseId: string; collection: DreamCollection }>(vault ? "/api/dreams/workspace?knowledgeBaseId=" + encodeURIComponent(vault.knowledgeBaseId) : "", revision);
  const [density, setDensity] = useState<OverviewDensity>("normal");
  const [dimension, setDimension] = useState<OverviewDimensionFilter>("all");
  const [ruleOpen, setRuleOpen] = useState(false);
  const [peek, setPeek] = useState<PeekState>();
  const [hoverId, setHoverId] = useState<string>();
  const [stack, setStack] = useState<SheetEntry[]>([]);
  const [wide, setWide] = useState(false);
  const [visited, setVisited] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<Record<string, SheetFeedback>>({});
  const [overallFeedback, setOverallFeedback] = useState<SheetFeedback>();
  const [toast, setToast] = useState("");
  const peekTimer = useRef<number | undefined>(undefined);
  const returnFocus = useRef<HTMLElement | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const ruleRef = useRef<HTMLDivElement>(null);
  const ruleButtonRef = useRef<HTMLButtonElement>(null);

  const closeSheet = useCallback(() => {
    setStack([]);
    setWide(false);
    window.setTimeout(() => returnFocus.current?.focus?.({ preventScroll: true }), 0);
  }, []);
  useDismissLayer(ruleOpen, () => setRuleOpen(false), { element: ruleRef, outside: true, ignore: ruleButtonRef });
  useDismissLayer(stack.length > 0, closeSheet, { priority: 2 });
  useEffect(() => () => {
    if (peekTimer.current) window.clearTimeout(peekTimer.current);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
  }, []);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 2600);
  }, []);

  const kindLabel = useCallback((kind: OverviewItem["kind"]) => t(KIND_LABEL[kind]), [t]);
  const dimensionLabel = useCallback((dim: OverviewDimension) => t(DIMENSION_LABEL[dim]), [t]);

  const displayItem = useCallback((item: OverviewItem) => {
    if (locale !== "en" || !isDemoLibrary(libraryId)) return { title: item.title, short: item.short, summary: item.summary };
    const title = demo.heading(item.relativePath || "", item.excerpt) || demo.exact(item.title) || demo.title(item.title);
    const rawSummary = (item.excerpt && demo.excerpt(item.relativePath || "", item.excerpt)) || item.summary;
    const summary = rawSummary.length > 260 ? `${rawSummary.slice(0, 260).trim()}…` : rawSummary;
    return { title, short: englishShortLabel(title), summary };
  }, [locale, libraryId, demo]);

  const displayStage = useCallback((stage: OverviewStage) => {
    if (locale !== "en" || !isDemoLibrary(libraryId)) return { title: stage.title, short: stage.short, range: stage.range, summary: stage.summary };
    const title = demo.title(stage.title);
    const short = (title.split(":")[0] || title).trim();
    const range = demo.title(stage.range);
    const rawSummary = (stage.excerpt && demo.excerpt(stage.relativePath || "", stage.excerpt)) || (stage.relativePath ? demo.excerpt(stage.relativePath, stage.summary) : "") || "";
    const summary = rawSummary.length > 260 ? `${rawSummary.slice(0, 260).trim()}…` : rawSummary;
    return { title, short, range: /[\u3400-\u9fff]/.test(range) ? "" : range, summary };
  }, [locale, libraryId, demo]);

  const dimensionCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const item of overview?.items ?? []) counts[item.dimension] = (counts[item.dimension] || 0) + 1;
    return counts;
  }, [overview]);
  const availableDimensions = useMemo(() => OVERVIEW_DIMENSIONS.filter((dim) => (dimensionCounts[dim] || 0) > 0), [dimensionCounts]);
  const effectiveDimension: OverviewDimensionFilter = dimension === "all" || availableDimensions.includes(dimension) ? dimension : "all";

  const selection = useMemo(() => overview ? selectOverview(overview, density, effectiveDimension) : undefined, [overview, density, effectiveDimension]);
  const densityCounts = useMemo<Record<OverviewDensity, number> | undefined>(() => overview ? overviewDensityCounts(overview) : undefined, [overview]);
  const stageDisplays = useMemo(() => new Map((overview?.stages ?? []).map((stage) => [stage.id, displayStage(stage)] as const)), [overview, displayStage]);
  const layout = useMemo<OverviewLayout | undefined>(() => {
    if (!overview || !selection) return undefined;
    return layoutOverview({
      stages: overview.stages.map((stage) => ({ id: stage.id, short: stageDisplays.get(stage.id)?.short || stage.short, range: stageDisplays.get(stage.id)?.range || stage.range })),
      items: selection.visibleItems,
      asks: selection.visibleAsks,
      tiers: selection.tiers,
    });
  }, [overview, selection, stageDisplays]);

  const { ref: roadRef, scale } = useRoadScale(Boolean(overview) && !loading && !error);

  const mapGroups = useMemo<MapGroup[]>(() => {
    const count = (category: string) => vault?.categories?.[category] ?? (category === "sources" ? overview?.meta.sourceCount ?? 0 : 0);
    return [
      { label: t("结论与回应"), description: t("我对你说的话"), entries: [
        { label: t("个人主线"), count: count("personal-lines"), to: "/insights" },
        { label: t("近况回信"), count: count("letters"), to: "/letters" },
      ] },
      { label: t("模式"), description: t("反复发生的、正在照看的、你自己总结的"), entries: [
        { label: t("反复循环"), count: count("cycles"), to: "/insights" },
        { label: t("现实系统"), count: count("systems"), to: "/insights" },
        { label: t("思维模型"), count: count("mental-models"), to: "/insights" },
      ] },
      { label: t("经历与人"), description: t("具体发生过什么，和谁一起"), entries: [
        { label: t("人生阶段"), count: count("life-stages"), to: "/timeline" },
        { label: t("关键事件"), count: count("events"), to: "/timeline" },
        { label: t("人物关系图谱"), count: count("relationship-roles"), to: "/relationships" },
        { label: t("人物与城市"), count: count("entities"), to: "/relationships" },
      ] },
      { label: t("你的原话"), description: t("你自己写下的，我从不改动"), entries: [
        { label: t("生活记录"), count: count("sources"), to: "/sources" },
      ] },
    ];
  }, [vault, overview, t]);

  const openRoot = useCallback((entry: SheetEntry, trigger?: HTMLElement | null) => {
    setRuleOpen(false);
    hidePeek();
    if (trigger) returnFocus.current = trigger;
    setStack([entry]);
    setWide(false);
    if (entry.kind === "item") setVisited((prev) => prev.includes(entry.itemId) ? prev : [...prev, entry.itemId]);
  }, []);
  const openEntry = useCallback((entry: SheetEntry) => {
    hidePeek();
    setStack((prev) => [...prev, entry]);
    if (entry.kind === "item") setVisited((prev) => prev.includes(entry.itemId) ? prev : [...prev, entry.itemId]);
  }, []);

  function hidePeek() {
    if (peekTimer.current) window.clearTimeout(peekTimer.current);
    setPeek(undefined);
  }
  function schedulePeek(item: OverviewItem, element: HTMLElement) {
    if (peekTimer.current) window.clearTimeout(peekTimer.current);
    const show = () => {
      const rect = element.getBoundingClientRect();
      setPeek({ itemId: item.id, left: rect.left, top: rect.top, bottom: rect.bottom, width: rect.width });
    };
    peekTimer.current = window.setTimeout(show, 380);
  }
  function focusPeek(item: OverviewItem, element: HTMLElement) {
    if (peekTimer.current) window.clearTimeout(peekTimer.current);
    const rect = element.getBoundingClientRect();
    setPeek({ itemId: item.id, left: rect.left, top: rect.top, bottom: rect.bottom, width: rect.width });
  }

  if (loading) return <Loading label={t("正在把理解铺到路上")} />;
  if (error || !overview) return <Empty>{error ? t(error) : t("暂时无法读取已有理解，请刷新重试。")}</Empty>;
  if (!selection || !layout) return <Empty>{t("暂时无法读取已有理解，请刷新重试。")}</Empty>;

  const peekItem = peek ? overview.items.find((item) => item.id === peek.itemId) : undefined;
  let peekStyle: CSSProperties | undefined;
  if (peek && typeof window !== "undefined") {
    const width = 290;
    const left = Math.min(Math.max(12, peek.left + peek.width / 2 - width / 2), window.innerWidth - width - 12);
    let top = peek.bottom + 10;
    if (top + 180 > window.innerHeight) top = Math.max(12, peek.top - 190);
    peekStyle = { left, top, width };
  }
  const hovered = hoverId ? overview.items.find((item) => item.id === hoverId) : undefined;
  const hoveredSpan = hovered && layout.spans[hovered.id];
  const related = new Set(hovered?.relatedIds ?? []);
  const hiddenByStage = selection.hiddenByStage;
  const days = vault ? companionshipDays(vault.companionshipStartedAt) : 1;
  const metaLine = vault
    ? t("来自 ${sources} 份生活记录 · 一起走了 ${days} 天", { sources: overview.meta.sourceCount, days })
    : t("来自 ${sources} 份生活记录", { sources: overview.meta.sourceCount });
  const countLine = effectiveDimension === "all"
    ? t("路上放了 ${shown} / ${total} 条", { shown: selection.counts.shown, total: selection.counts.total })
    : t("这一类放了 ${shown} / ${total} 条", { shown: selection.counts.shown, total: selection.counts.total });
  const stagePins = new Map(layout.stages.map((pin) => [pin.id, pin] as const));
  const stageByItem = new Map(overview.stages.map((stage) => [stage.id, stage] as const));
  const askLabel = t("我拿不准");
  const feedbackChoices: ReadonlyArray<readonly [SheetFeedback, string]> = [["like", "像"], ["part", "有一部分不对"], ["dislike", "不像"]];
  const dreamInsight = dreams && vault && dreams.knowledgeBaseId === vault.knowledgeBaseId ? dreams.collection.insights.at(-1) : undefined;

  const chooseFeedback = (itemId: string, choice: SheetFeedback) => {
    setFeedback((prev) => ({ ...prev, [itemId]: choice }));
    notify(choice === "like" ? t("好，我会把它记作已确认。") : choice === "part" ? t("已记下。可以和 TA 聊聊哪里不对。") : t("已记下。可以和 TA 聊聊哪里不像。"));
  };
  const chooseOverall = (choice: SheetFeedback) => {
    setOverallFeedback(choice);
    notify(choice === "like" ? t("好，谢谢你告诉我。") : t("已记下。可以点「聊聊」说说哪里不像。"));
  };

  return <div className={`overview-page${stack.length ? " has-sheet" : ""}${stack.length > 0 || scale < 0.58 ? " is-compact" : ""}${wide ? " is-wide" : ""}`} data-overview-density={density} data-overview-dimension={effectiveDimension}>
    <div className="overview-main">
      <header className="overview-top">
        <div className="overview-intro">
          <span className="overview-kicker">{t("已有理解 · 总览")}</span>
          <h1>{t("我读到的你")}</h1>
          <p>{t("沿着这条路走来。圈越大，依据越多；小点是零散的细节。")}</p>
          <p className="overview-meta">{metaLine}</p>
          {dreamInsight ? <Link to="/dreams/insights" className="overview-dream">
            <h2>{t("从梦境带回的洞察")}</h2>
            <p>{dreamInsight.text}</p>
            <b>{t("查看已收藏的洞察")}</b>
          </Link> : null}
        </div>
        <div className="overview-density">
          <div className="overview-seg" role="group" aria-label={t("路上放多少")}>
            {OVERVIEW_DENSITIES.map((mode) => <button key={mode} type="button" aria-pressed={density === mode} onClick={() => setDensity(mode)}>
              {t(mode === "focus" ? "精选" : mode === "normal" ? "常规" : "全部")}
            </button>)}
          </div>
          <div className="overview-why">
            <span>{countLine}</span>
            <button ref={ruleButtonRef} type="button" id="overview-rule-button" aria-expanded={ruleOpen} aria-controls="overview-rule" onClick={() => setRuleOpen((value) => !value)}>{t("怎么选的？")}</button>
          </div>
          {ruleOpen ? <div className="overview-rule" id="overview-rule" ref={ruleRef} role="dialog" aria-label={t("路上放哪些")}>
            <h3>{t("路上放哪些？")}</h3>
            <p>{t("每条理解都有个分量，分量高的先上路。分量看这几件事：")}</p>
            <div className="overview-rule-factors">
              <span>{t("依据多少")}</span><span>{t("最近更新")}</span><span>{t("跨了几段")}</span><span>{t("被别的页面引用")}</span><span>{t("事件重要度")}</span>
            </div>
            <ul className="overview-rule-tiers">
              <li><b>{t("精选")}</b><span>{t("分量较高的一批，每段至少留 2 条")}</span><em>{t("${count} 条", { count: densityCounts?.focus ?? 0 })}</em></li>
              <li><b>{t("常规")}</b><span>{t("按路的长短留一批，每段至少留 2 条")}</span><em>{t("${count} 条", { count: densityCounts?.normal ?? 0 })}</em></li>
              <li><b>{t("全部")}</b><span>{t("所有理解都上路，分量轻的化成小点")}</span><em>{t("${count} 条", { count: densityCounts?.all ?? 0 })}</em></li>
            </ul>
            <p>{t("没上路的不会消失：折进路牌，写着「还有 N 条」，点开路牌能看到这一段的全部。")}</p>
            <p>{t("点颜色只看那一类；分量和位置会按这一类重新排，不会空掉。")}</p>
          </div> : null}
        </div>
      </header>

      <div className="overview-road" ref={roadRef}>
        {overview.items.length ? <>
          <div className="overview-canvas" style={{ width: OVERVIEW_WIDTH * scale, height: OVERVIEW_HEIGHT * scale }}>
            <svg className="overview-road-svg" viewBox={`0 0 ${OVERVIEW_WIDTH} ${OVERVIEW_HEIGHT}`} aria-hidden="true">
              <path d={layout.path} fill="none" stroke="var(--line-strong)" strokeWidth={layout.roadWidth + 12} strokeLinecap="round" strokeLinejoin="round" />
              <path d={layout.path} fill="none" stroke="var(--surface-tinted)" strokeWidth={layout.roadWidth} strokeLinecap="round" strokeLinejoin="round" />
              <path d={layout.path} fill="none" stroke="var(--paper)" strokeWidth="2.5" strokeDasharray="10 14" strokeLinecap="round" opacity="0.95" />
              <g className="overview-ticks">{layout.ticks.map((tick, index) => <g key={index}><line x1={tick.x1} y1={tick.y1} x2={tick.x2} y2={tick.y2} stroke="var(--line-strong)" strokeWidth="1.4" /><circle cx={tick.x1} cy={tick.y1} r="4.5" fill="var(--paper)" stroke="var(--accent)" strokeWidth="2" /></g>)}</g>
              {hovered && hoveredSpan ? <path className={`overview-span is-kind-${hovered.kind}`} d={hoveredSpan} fill="none" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" opacity="0.5" /> : null}
              <g className="overview-ask-links">{layout.asks.map((ask, index) => {
                const fromX = layout.end.x + 16;
                const fromY = layout.end.y + 4;
                const toX = ask.x - ask.radius * 0.85;
                const toY = ask.y - ask.radius * 0.75;
                const midX = (fromX + ask.x) / 2 + 24 + index * 2;
                const midY = (fromY + ask.y) / 2 - 24;
                return <path key={ask.id} d={`M${fromX} ${fromY} Q${midX} ${midY} ${toX} ${toY}`} fill="none" stroke="var(--warm)" strokeWidth="1.5" strokeDasharray="3 7" strokeLinecap="round" opacity="0.75" />;
              })}</g>
              <circle className="overview-pulse" cx={layout.end.x} cy={layout.end.y} r="16" fill="var(--warm)" />
              <circle cx={layout.end.x} cy={layout.end.y} r="17" fill="var(--warm)" />
            </svg>

            {layout.bubbles.map((bubble) => {
              const item = selection.visibleItems.find((candidate) => candidate.id === bubble.id);
              if (!item) return null;
              const shown = displayItem(item);
              const label = overviewBubbleLines(shown.short, bubble.tier, bubble.radius, scale);
              const diameter = bubble.radius * 2 * scale;
              const isVisited = visited.includes(item.id);
              const isRelated = hoverId !== bubble.id && related.has(bubble.id);
              return <button key={item.id} type="button" data-overview-item={item.id} data-kind={item.kind} data-tier={bubble.tier}
                className={`overview-bubble is-kind-${item.kind} tier-${bubble.tier}${isVisited ? " is-visited" : ""}${isRelated ? " is-related" : ""}`}
                style={{ left: (bubble.x - bubble.radius) * scale, top: (bubble.y - bubble.radius) * scale, width: diameter, height: diameter, fontSize: label ? `${label.fontSize}px` : undefined }}
                aria-label={`${kindLabel(item.kind)}：${shown.title}，${t("分量 ${weight}", { weight: item.weight })}`}
                onMouseEnter={(event) => { setHoverId(item.id); schedulePeek(item, event.currentTarget); }}
                onMouseLeave={() => { setHoverId(undefined); hidePeek(); }}
                onFocus={(event) => { setHoverId(item.id); focusPeek(item, event.currentTarget); }}
                onBlur={() => { setHoverId(undefined); hidePeek(); }}
                onClick={(event) => openRoot({ kind: "item", itemId: item.id }, event.currentTarget)}
              >
                {label?.lines.map((line, index) => <span key={index}>{line}</span>)}
              </button>;
            })}

            {overview.stages.map((stage) => {
              const pin = stagePins.get(stage.id);
              const shown = stageDisplays.get(stage.id) || { short: stage.short, range: stage.range };
              if (!pin) return null;
              const hidden = hiddenByStage.get(stage.id) || 0;
              const compact = stack.length > 0 || scale < 0.58;
              const pinScale = compact ? Math.min(0.74, Math.max(0.58, scale + 0.06)) : Math.min(1, Math.max(0.78, scale + 0.08));
              return <button key={stage.id} type="button" data-overview-stage={stage.id}
                className={`overview-pin${stage.current ? " is-current" : ""}`}
                style={{ left: pin.x * scale, top: pin.y * scale, width: pin.width, height: 64, transform: `translate(-50%, -50%) scale(${pinScale})` }}
                aria-label={`${t("人生阶段")}：${shown.short}${shown.range ? `，${shown.range}` : ""}${hidden ? `，${t("还有 ${count} 条", { count: hidden })}` : ""}`}
                onMouseEnter={() => setHoverId(undefined)}
                onClick={(event) => openRoot({ kind: "stage", stageId: stage.id }, event.currentTarget)}
              >
                <b>{shown.short}</b>
                {shown.range ? <small>{shown.range}</small> : null}
                {hidden > 0 ? <em className="overview-pin-rest">{t("还有 ${count} 条 ›", { count: hidden })}</em> : null}
              </button>;
            })}

            <div className="overview-here" style={{ left: (layout.end.x + 72) * scale, top: layout.end.y * scale }}>{t("你在这里")}</div>
            {layout.asks.length ? <div className="overview-ask-cap" style={{ left: (layout.asks.length > 3 ? 1093 : 1082) * scale, top: 136 * scale, fontSize: `${Math.max(10, 11.5 * scale + 2)}px` }}>{askLabel}</div> : null}

            {layout.asks.map((askLayout) => {
              const item = selection.visibleAsks.find((candidate) => candidate.id === askLayout.id);
              if (!item) return null;
              const shown = displayItem(item);
              const label = overviewBubbleLines(shown.short, 2, askLayout.radius, scale);
              const diameter = askLayout.radius * 2 * scale;
              const isVisited = visited.includes(item.id);
              return <button key={item.id} type="button" data-overview-item={item.id} data-kind="ask" data-tier="ask"
                className={`overview-bubble overview-bubble-ask tier-2${isVisited ? " is-visited" : ""}`}
                style={{ left: (askLayout.x - askLayout.radius) * scale, top: (askLayout.y - askLayout.radius) * scale, width: diameter, height: diameter, fontSize: label ? `${label.fontSize}px` : undefined }}
                aria-label={`${askLabel}：${shown.title}`}
                onMouseEnter={(event) => { setHoverId(item.id); schedulePeek(item, event.currentTarget); }}
                onMouseLeave={() => { setHoverId(undefined); hidePeek(); }}
                onFocus={(event) => { setHoverId(item.id); focusPeek(item, event.currentTarget); }}
                onBlur={() => { setHoverId(undefined); hidePeek(); }}
                onClick={(event) => openRoot({ kind: "item", itemId: item.id }, event.currentTarget)}
              >
                {label?.lines.map((line, index) => <span key={index}>{line}</span>)}
              </button>;
            })}
          </div>
        </> : <div className="overview-empty">
          <h2>{t("路上还没有放上理解")}</h2>
          <p>{t("先去记一笔，或从生活记录里整理出第一条理解。")}</p>
          <div><Link to="/sources">{t("打开生活记录")}</Link><Link to="/questions">{t("去值得聊聊")}</Link></div>
        </div>}

        <div className="overview-legend" role="group" aria-label={t("按颜色只看某一类")}>
          <span className="overview-legend-cap">{t("颜色，点一下只看这一类")}</span>
          <button type="button" className="overview-fchip is-all" data-dimension="all" aria-pressed={effectiveDimension === "all"} onClick={() => setDimension("all")}><i aria-hidden="true" /><span>{t("全部")}</span></button>
          {availableDimensions.map((dim) => <button key={dim} type="button" className={`overview-fchip is-kind-${dim}`} data-dimension={dim} aria-pressed={effectiveDimension === dim} title={dimensionLabel(dim)} onClick={() => setDimension(dim)}>
            <i aria-hidden="true" /><span>{dimensionLabel(dim)}</span>
          </button>)}
        </div>
      </div>

      <div className="overview-bar">
        <button type="button" className="overview-map-trigger" onClick={(event) => openRoot({ kind: "map" }, event.currentTarget)}><MapIcon size={15} />{t("这些理解在知识库里是怎么放的")}</button>
        <span className="overview-spacer" />
        <span className="overview-read-count">{t("读过 ${count} 处", { count: visited.length })}</span>
        <div className="overview-overall" role="group" aria-label={t("整体像你吗")}>
          <span>{t("整体像你吗？")}</span>
          {feedbackChoices.map(([choice, label]) => <button key={choice} type="button" className={`overview-pill${overallFeedback === choice ? " is-on" : ""}`} aria-pressed={overallFeedback === choice} onClick={() => chooseOverall(choice)}>{t(label)}</button>)}
        </div>
      </div>
    </div>

    <OverviewSheet
      revision={revision}
      overview={overview}
      stack={stack}
      wide={wide}
      visited={visited}
      feedback={feedback}
      mapGroups={mapGroups}
      kindLabel={kindLabel}
      displayItem={displayItem}
      displayStage={displayStage}
      onFeedback={chooseFeedback}
      onBack={() => setStack((prev) => prev.length > 1 ? prev.slice(0, -1) : prev)}
      onClose={closeSheet}
      onToggleWide={() => setWide((value) => !value)}
      onOpen={openEntry}
    />

    {peek && peekItem && peekStyle ? (() => {
      const shown = displayItem(peekItem);
      const stage = stageByItem.get(peekItem.stageId);
      return <div className="overview-peek" role="tooltip" style={peekStyle}>
        <span className={`overview-kind-tag is-kind-${peekItem.kind}`}>{kindLabel(peekItem.kind)}</span>
        <h6>{shown.title}</h6>
        <p>{peekItem.kind === "ask" ? peekItem.ask?.question || shown.summary : shown.summary}</p>
        <small>{t("分量 ${weight} · 依据 ${evidence} 条", { weight: peekItem.weight, evidence: peekItem.evidenceCount })}{stage ? ` · ${stageDisplays.get(stage.id)?.short || stage.short}` : ""}</small>
        <b>{t("点击在右侧读 →")}</b>
      </div>;
    })() : null}

    <div className={`overview-toast${toast ? " is-on" : ""}`} role="status" aria-live="polite">{toast}</div>

    {refreshError ? <div className="overview-refresh-error" role="status">{t("刚才刷新失败，现在看到的是上一次的内容。")}</div> : null}
    <PageAgentContext context={{
      scope: t("已有理解"),
      title: t("已有理解总览"),
      summary: t("当前有 ${pageCount} 条已有理解，来自 ${sourceCount} 份生活记录。", { pageCount: overview.meta.pageCount, sourceCount: overview.meta.sourceCount }),
      defaultMode: "read",
      suggestions: [t("当前哪些理解证据最充分，哪些地方还需要我亲自补充？"), t("结合最近更新的内容，现在最值得继续聊什么？")],
    }} />
  </div>;
}
