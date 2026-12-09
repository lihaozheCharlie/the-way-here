import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { BookPage, PagerMore } from "../../shared/book/BookPage";
import { useColumnPager } from "../../shared/book/paging";
import { useBookTurn } from "../../shared/book/turn";
import { uiDateLocale, useDemoLabels, useI18n } from "../../shared/i18n";
import { PageAgentContext } from "../desktop/InspectorContext";
import { openContextAgent } from "../collaboration/model";
import { generateTopics, readGeneratedTopics, useTalkTopics, type TalkTopic } from "./book-talks";

type Row = { key: string; number: string; title: string; basis: string; to: string; topicId?: string };

export const talkPath = (id: string) => `/focus/${encodeURIComponent(id)}`;

export function topicTitle(demo: ReturnType<typeof useDemoLabels>, topic: TalkTopic): string {
  return demo.title(topic.question?.question ?? topic.title);
}

/** 值得聊聊：从记录里长出来的问题，像目录一样列着，写不下就翻页。 */
export function BookTalks({ revision, libraryId }: { revision: number; libraryId: string | null }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const navigate = useNavigate();
  const location = useLocation();
  const turn = useBookTurn();
  const topics = useTalkTopics(revision, libraryId);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [directionOpen, setDirectionOpen] = useState(false);
  const [direction, setDirection] = useState("");
  const [fresh, setFresh] = useState(() => readGeneratedTopics(libraryId));
  const closedId = (location.state as { closed?: string } | null)?.closed;
  const closedTitle = topics.history.find((topic) => topic.id === closedId)?.title;
  const [listRoot, listCols, pager] = useColumnPager(`${libraryId}:${fresh.length}:${closedId ?? ""}`);

  const rows: Row[] = [
    ...fresh.map((topic, index): Row => ({
      key: topic.id, number: t("问 ${n}", { n: index + 1 }), title: topic.question, to: talkPath(topic.id),
      basis: t("依据　${basis}", { basis: t("从你说的方向出发，不代表已有记录") }),
    })),
    ...topics.open.map((topic, index): Row => {
      const question = topic.question!;
      const basis = question.basis.map(demo.title);
      return {
        key: topic.id, topicId: topic.id, number: t("问 ${n}", { n: index + 1 }), title: demo.title(question.question), to: talkPath(topic.id),
        basis: t("依据　${basis}　·　${status}", {
          basis: basis.length > 1 ? t("${title} 等 ${count} 条", { title: basis[0]!, count: basis.length }) : basis[0] ?? "",
          status: topic.turns.length ? t("已聊 ${count} 轮", { count: topic.turns.length }) : t("还没开口"),
        }),
      };
    }),
  ];

  function open(to: string) {
    if (turn) turn("forward", () => navigate(to)); else navigate(to);
  }
  function generate() {
    const value = direction.trim();
    if (!value) return;
    setFresh(generateTopics(libraryId, value));
    setDirection(""); setDirectionOpen(false);
  }

  const first = topics.open[0]?.question;

  return <>
    <BookPage page="talks" title={t("值得聊聊")} sub={t("从你的记录里长出来的几个问题")} pager={pager}
      tools={<>
        <button type="button" onClick={() => setHistoryOpen(true)}>{t("往期话题")}{topics.history.length ? ` (${topics.history.length})` : ""}</button>
        <button type="button" aria-pressed={directionOpen} onClick={() => setDirectionOpen((value) => !value)}>{t("换个方向 ›")}</button>
        <button type="button" onClick={() => openContextAgent({ mode: "auto", view: "compose" })}>{t("直接跟小柴说 ›")}</button>
      </>}>
      <div className="wr talks">
        {closedId && closedTitle ? <p className="book-note undo" role="status">{t("已收起这个问题。")}<button type="button" className="lk" onClick={() => { topics.reopen(closedId); navigate("/questions", { replace: true, state: null }); }}>{t("撤销")}</button></p> : null}
        {directionOpen ? <form className="sx" onSubmit={(event) => { event.preventDefault(); generate(); }}>
          <input aria-label={t("想聊的方向")} placeholder={t("写下你想聊的方向…")} value={direction} onChange={(event) => setDirection(event.target.value)} />
          <button type="submit" className="btn" disabled={!direction.trim()}>{t("生成新话题")}</button>
        </form> : null}
        {fresh.length ? <p className="book-note">{t("这几问是按你说的方向拟出来的，不代表已有的记忆线索。")}</p> : null}
        <div className="pgs lsq" ref={listRoot}><div className="cols" ref={listCols}><div className="qlist">
          {topics.error ? <p className="book-note" role="alert">{t("值得聊聊暂时读不出来，请刷新重试。")}</p> : null}
          {!topics.error && topics.loading && !rows.length ? <p className="book-note" role="status">{t("正在找出还想听你说的地方…")}</p> : null}
          {!topics.error && !topics.loading && !rows.length ? <p className="book-note">{t("还没有可以聊的问题。多记几篇生活，这里会长出来。")}</p> : null}
          {rows.map((row) => <button key={row.key} type="button" data-topic={row.topicId} onClick={() => open(row.to)}>
            <span className="n">{row.number}</span><span className="qt">{row.title}</span><span className="qs">{row.basis}</span>
          </button>)}
        </div></div></div>
      </div>
      {historyOpen ? <TopicHistory topics={topics.history} close={() => setHistoryOpen(false)} pick={(topic) => {
        setHistoryOpen(false);
        // 聊过几句又收起的话题，翻出来接着聊时也重新放回列表。
      if (topics.isClosed(topic.id)) topics.reopen(topic.id);
        open(talkPath(topic.id));
      }} /> : null}
    </BookPage>
    <PageAgentContext context={{ scope: t("值得聊聊"), title: t("最近值得聊的话题"), summary: t("从具体线索里挑一个想说的，我会沿着它继续问。"), suggestions: first ? [first.agentPrompt, t("我想从最近一件还没有说清楚的事开始。")] : [] }} />
  </>;
}

function statusLabel(status: TalkTopic["status"], t: (key: string) => string): string {
  return t(status === "built" ? "已整理" : status === "closed" ? "已关闭" : "聊到一半");
}

/** 往期话题：聊完的、聊到一半的、收起过的；一页放不下就翻页。 */
function TopicHistory({ topics, close, pick }: { topics: TalkTopic[]; close: () => void; pick: (topic: TalkTopic) => void }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const [listRoot, listCols, pager] = useColumnPager();
  const shut = useRef<HTMLButtonElement>(null);
  const shutAction = useRef(close);
  useEffect(() => { shutAction.current = close; });
  const returnFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    returnFocus.current = document.activeElement as HTMLElement | null;
    shut.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); shutAction.current(); } };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); returnFocus.current?.focus(); };
  }, []);
  return <div className="ovl history" role="dialog" aria-modal="true" aria-label={t("往期话题")}>
    <div className="ovh"><div><div className="pencil-note">{t("聊完的、聊到一半的、收起的，都在这里")}</div><h3>{t("往期话题")}</h3></div><button type="button" className="lk" ref={shut} onClick={close}>{t("合上")}</button></div>
    <div className="ovb">
      <div className="pgs ovp" ref={listRoot} aria-label={t("往期话题")}><div className="cols" ref={listCols}>
        {topics.map((topic) => <div className="li-row" key={topic.id}>
          <div className="li"><b>{topicTitle(demo, topic)}</b><small>{statusLabel(topic.status!, t)}{topic.latest ? ` · ${new Date(topic.latest.createdAt).toLocaleDateString(uiDateLocale())}` : ""}</small></div>
          <button type="button" className="lk" onClick={() => pick(topic)}>{t(topic.status === "closed" ? "恢复话题" : topic.status === "built" ? "回看对话" : "继续聊")}</button>
        </div>)}
        {!topics.length ? <p className="book-note">{t("这里暂时没有话题。")}</p> : null}
      </div></div>
      <PagerMore pager={pager} className="ovp" />
    </div>
    <div className="ovf"><span className="pencil-note">{t("这里只显示当前知识库里的话题。")}</span></div>
  </div>;
}
