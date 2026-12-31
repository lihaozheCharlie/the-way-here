import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { BookPage, PagerMore } from "../../shared/book/BookPage";
import { columnAt, useColumnPager, type ColumnPager } from "../../shared/book/paging";
import { useBookTurn } from "../../shared/book/turn";
import { pageHref, previewPageIdFromHref, useOpenPreviewPage } from "../../shared/routing";
import { useDemoLabels, useI18n } from "../../shared/i18n";
import { AgentDock } from "../collaboration/Collaboration";
import type { AgentContext, OpenContextAgentRequest } from "../collaboration/model";
import { generatedRequest, readGeneratedTopics, useTalkTopics } from "./book-talks";
import { talkPath, topicTitle } from "./BookTalks";

type Columns = { page: number; count: number };
/** 人在对话的哪儿：第几栏、一共几栏，以及是不是停在最后一栏。 */
export type Place = Columns & { atLatest: boolean };

/**
 * 交给对话区的页面上下文，挂上去那一刻定下来，之后不再变。
 * 对话区靠上下文认「是不是换了页面」（agentContextIdentity）。today 比 /api/runs 晚到时，同一个话题的标题会从聊天记录上的换成问题自己的，
 * 上下文跟着变，对话区就把已经找回来的对话清成空白的新话题，后面写的话也不再挂在这个话题下。
 */
export function useDockedContext(key: string, context: AgentContext | undefined): AgentContext | undefined {
  const [docked, setDocked] = useState<{ key: string; context: AgentContext }>();
  if (context && docked?.key !== key) setDocked({ key, context });
  return docked?.key === key ? docked.context : context;
}

/**
 * 分栏变了以后人该落在哪一栏。人在最后一栏：新来的话（发出去一句、小柔回了话）带着他走到新的最后一栏。
 * 人在前面几栏读着：停在原来那一栏，不打断。第一次看到这个话题的分栏：落在开头（只有一栏时本来就在最后）。
 * 栏数没变、位置变了，是人自己（或者键盘带着焦点）走到了别的栏：跟着人，记下他现在在哪儿。
 * 分栏容器刚换了一个（发出去一句话，对话重新挂上）时位置从头算起，那不是人走的，按上面说的来。
 */
export function nextPlace(before: Place | undefined, now: Columns, remounted = false): Place {
  if (!before) return { ...now, atLatest: now.page >= now.count - 1 };
  if (!remounted && before.count === now.count && before.page !== now.page) return { page: now.page, count: now.count, atLatest: now.page >= now.count - 1 };
  if (before.atLatest) return { page: now.count - 1, count: now.count, atLatest: true };
  return { page: Math.min(before.page, now.count - 1), count: now.count, atLatest: now.page >= now.count - 1 };
}

/** 最后一段话后面还跟着一小块（复制和时间、正在回复、继续生成），它跑到了话的后面一栏：那一栏里只剩它自己。 */
export function tailLeftAlone(wordsColumn: number, tailColumn: number): boolean {
  return tailColumn > wordsColumn;
}

/**
 * 那一小块落单在最后一栏时，把回话的最后一段也带到那一栏去：人跟着新来的话翻到最后一栏，看到的是话，不是一行按钮。
 * 浏览器只会把「放得下的前一个兄弟」一起挪过来，这一小块前面是整篇回话，挪不动（book-talk.css 里的 break-before: avoid 管不到它），所以直接在最后一段前面强制分栏。
 * 带得动才带：最后一段和这一小块加起来放得进一栏。
 */
function keepTailWithWords(cols: HTMLElement) {
  const turn = cols.querySelector<HTMLElement>(".context-thread-turn:last-of-type");
  const tail = turn?.lastElementChild;
  const words = turn?.querySelector(".context-run-answer")?.lastElementChild;
  if (!(tail instanceof HTMLElement) || !(words instanceof HTMLElement) || tail.contains(words)) return;
  if (/^(PRE|TABLE)$/.test(words.tagName) || words.offsetHeight + tail.offsetHeight + 16 > cols.clientHeight) return;
  // 它在哪一栏：最后一块的左缘落在第几栏。
  const column = (element: Element) => {
    const box = [...element.getClientRects()].at(-1);
    return box ? columnAt(cols, box.left) : -1;
  };
  words.style.breakBefore = "";
  if (tailLeftAlone(column(words), column(tail))) words.style.breakBefore = "column";
}

/**
 * 分栏容器是对话区自己挂上的，比这一页晚（换一轮对话时还会先撤掉再挂上）。
 * 它挂上、撤掉时说一声，这一页跟着渲染一次，useColumnPager 才会去量它。放在对话正下方，对话区不显示对话的时候它也不在。
 */
function ThreadPresence({ onChange }: { onChange: (present: boolean) => void }) {
  useLayoutEffect(() => { onChange(true); return () => onChange(false); }, [onChange]);
  return null;
}

export function BookTalk({ revision, libraryId }: { revision: number; libraryId: string | null }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const { topicId = "" } = useParams();
  const navigate = useNavigate();
  const turn = useBookTurn();
  const topics = useTalkTopics(revision, libraryId);
  const index = topics.open.findIndex((topic) => topic.id === topicId);
  const question = topics.open[index]?.question;
  const past = topics.history.find((topic) => topic.id === topicId);
  const generated = useMemo(() => readGeneratedTopics(libraryId).find((topic) => topic.id === topicId), [libraryId, topicId]);

  const title = question ? demo.title(question.question) : past ? topicTitle(demo, past) : generated?.question;
  const request: OpenContextAgentRequest | undefined = generated ? generatedRequest(generated)
    : question ? { mode: "auto", attachedContext: { topicId: question.id, title: question.question, currentUnderstanding: question.currentUnderstanding, reason: question.reason } }
    : past?.latest ? { runId: past.latest.id }
    : undefined;
  const pageContext: AgentContext = { scope: t("值得聊聊"), title: title ?? topicId, summary: question ? [question.currentUnderstanding, question.reason].filter(Boolean).join("\n") : undefined, suggestions: [] };
  // 对话区挂上去之后，它拿到的页面上下文就不再变。
  const docked = useDockedContext(topicId, request ? pageContext : undefined);
  const openPreview = useOpenPreviewPage();
  const count = topics.open.length;
  const basis = question ? demo.title(question.basis[0] ?? "") : generated ? t("从你说的方向「${direction}」出发", { direction: generated.direction }) : past ? t("之前聊过的话") : "";
  // today 还没到的时候这一页是什么还说不准：先不说「找不到了」。
  const waiting = topics.loading && !request;

  // 对话像书页一样分栏，页脚和「接下页」翻的是同一组分栏。
  const [threadRoot, threadCols, columns] = useColumnPager(topicId);
  const [threadMounted, setThreadMounted] = useState(false);
  const place = useRef<{ topic: string; place: Place } | undefined>(undefined);
  const seen = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const root = threadRoot.current;
    const cols = threadCols.current;
    if (!threadMounted || !root || !cols?.clientWidth) return;
    keepTailWithWords(cols);
    const now = { page: Math.round(cols.scrollLeft / cols.clientWidth), count: Number(root.dataset.n) || 1 };
    const remounted = seen.current !== cols;
    seen.current = cols;
    const target = nextPlace(place.current?.topic === topicId ? place.current.place : undefined, now, remounted);
    place.current = { topic: topicId, place: target };
    if (target.page !== now.page) columns.setPage(target.page);
  });
  // 人自己翻页：翻到最后一栏，之后新来的话带着他走；停在前面几栏，就不打断。
  const pager: ColumnPager = { page: columns.page, count: columns.count, setPage: (next) => {
    const count = Number(threadRoot.current?.dataset.n) || columns.count;
    place.current = { topic: topicId, place: { page: next, count, atLatest: next >= count - 1 } };
    columns.setPage(next);
  } };

  function go(direction: "forward" | "backward", to: string, state?: unknown) {
    if (turn) turn(direction, () => navigate(to, state === undefined ? undefined : { state })); else navigate(to, state === undefined ? undefined : { state });
  }
  function jump(direction: 1 | -1) {
    const target = topics.open[index + direction];
    if (target) go(direction > 0 ? "forward" : "backward", talkPath(target.id));
  }
  function setAside() {
    if (!question) return;
    topics.close(question.id);
    go("backward", "/questions", { closed: question.id });
  }

  const basisLink = question?.pageId ? pageHref(question.pageId) : question?.sourceHref;
  const basisPageId = question?.pageId ?? previewPageIdFromHref(question?.sourceHref);

  return <>
    <BookPage page="talk" pager={pager} tools={<>
      <button type="button" disabled={index <= 0} onClick={() => jump(-1)}>‹ {t("上一个")}</button>
      {count && index >= 0 ? <span>{index + 1} / {count}</span> : null}
      <button type="button" disabled={index < 0 || index >= count - 1} onClick={() => jump(1)}>{t("下一个")} ›</button>
      {basisPageId ? <button type="button" onClick={() => openPreview(basisPageId)}>{t("依据")} ›</button> : basisLink ? <Link to={basisLink}>{t("依据")} ›</Link> : null}
      {question ? <button type="button" onClick={setAside}>{t("不聊这个")}</button> : null}
    </>}>
      <div className="wr talk">
        <div className="qz">{title ?? (waiting ? "\u00a0" : t("这个话题找不到了。"))}</div>
        <div className="pencil-note basis">{basis ? t("依据　${basis}", { basis }) : t("依据")}</div>
        {request ? <div className="talk-dock" style={{ "--who-me": `"${t("我")}"`, "--who-chai": `"${t("小柴")}"`, "--send-label": `"${t("写下去")}"`, "--stop-label": `"${t("停一下")}"` } as CSSProperties}><AgentDock key={topicId} revision={revision} context={docked ?? pageContext} initialRequest={request} composePlaceholder={t("接着写……")} embedded paged={{ columns: [threadRoot, threadCols], below: <><ThreadPresence onChange={setThreadMounted} /><PagerMore pager={pager} className="tk" /></> }} /></div>
          : waiting ? null : <p className="book-note">{t("它可能来自别的知识库，或者已经被收起。")}<button type="button" className="lk" onClick={() => go("backward", "/questions")}>{t("回到值得聊聊")}</button></p>}
      </div>
    </BookPage>
  </>;
}
