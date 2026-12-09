import { useMemo, type CSSProperties } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { BookPage } from "../../shared/book/BookPage";
import { useBookTurn } from "../../shared/book/turn";
import { pageHref, type ReturnContext } from "../../shared/routing";
import { useDemoLabels, useI18n } from "../../shared/i18n";
import { AgentDock } from "../collaboration/Collaboration";
import type { AgentContext, OpenContextAgentRequest } from "../collaboration/model";
import { generatedRequest, readGeneratedTopics, useTalkTopics } from "./book-talks";
import { talkPath, topicTitle } from "./BookTalks";

/** 一个值得聊聊的问题：上面是问题和它的依据，下面是和小柴就它说过的话。 */
export function BookTalk({ revision, libraryId }: { revision: number; libraryId: string | null }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const { topicId = "" } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const turn = useBookTurn();
  const topics = useTalkTopics(revision, libraryId);
  const index = topics.open.findIndex((topic) => topic.id === topicId);
  const question = topics.open[index]?.question;
  const past = topics.history.find((topic) => topic.id === topicId);
  const generated = useMemo(() => readGeneratedTopics(libraryId).find((topic) => topic.id === topicId), [libraryId, topicId]);

  const title = question ? demo.title(question.question) : past ? topicTitle(demo, past) : generated?.question;
  // 打开这一页就带上话题：有聊过的就接着那次，没聊过就从这个问题开始。
  const request: OpenContextAgentRequest | undefined = generated ? generatedRequest(generated)
    : question ? { mode: "auto", attachedContext: { topicId: question.id, title: question.question, currentUnderstanding: question.currentUnderstanding, reason: question.reason } }
    : past?.latest ? { runId: past.latest.id }
    : undefined;
  const agentContext: AgentContext = { scope: t("值得聊聊"), title: title ?? topicId, summary: question ? [question.currentUnderstanding, question.reason].filter(Boolean).join("\n") : undefined, suggestions: [] };
  const here: ReturnContext = { returnTo: `${location.pathname}${location.search}`, returnLabel: t("返回这个话题") };
  const count = topics.open.length;
  const basis = question ? demo.title(question.basis[0] ?? "") : generated ? t("从你说的方向「${direction}」出发", { direction: generated.direction }) : past ? t("之前聊过的话") : "";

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

  return <>
    <BookPage page="talk" tools={<>
      <button type="button" disabled={index <= 0} onClick={() => jump(-1)}>‹ {t("上一个")}</button>
      {count && index >= 0 ? <span>{index + 1} / {count}</span> : null}
      <button type="button" disabled={index < 0 || index >= count - 1} onClick={() => jump(1)}>{t("下一个")} ›</button>
      {basisLink ? <Link to={basisLink} state={here}>{t("依据")} ›</Link> : null}
      {question ? <button type="button" onClick={setAside}>{t("不聊这个")}</button> : null}
    </>}>
      <div className="wr talk">
        <div className="qz">{title ?? t("这个话题找不到了。")}</div>
        <div className="pencil-note basis">{basis ? t("依据　${basis}", { basis }) : t("依据")}</div>
        {request ? <div className="talk-dock" style={{ "--who-me": `"${t("我")}"`, "--who-chai": `"${t("小柴")}"`, "--send-label": `"${t("写下去")}"`, "--stop-label": `"${t("停一下")}"` } as CSSProperties}><AgentDock key={topicId} revision={revision} context={agentContext} initialRequest={request} composePlaceholder={t("接着写……")} embedded /></div>
          : <p className="book-note">{t("它可能来自别的知识库，或者已经被收起。")}<button type="button" className="lk" onClick={() => go("backward", "/questions")}>{t("回到值得聊聊")}</button></p>}
      </div>
    </BookPage>
  </>;
}
