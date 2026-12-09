import { useEffect, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { useNavigate } from "react-router-dom";
import type { BookPageDef } from "../../shared/book/registry";
import { useBookTurn } from "../../shared/book/turn";
import { useI18n } from "../../shared/i18n";
import { openContextAgent } from "../../features/collaboration/model";
import { diaryInProgress, type DiaryRunState } from "../../features/overview/useDiaryRun";
import { recordLink } from "../../features/sources/BookRecords";
import { bubbleRetired, companionTip, offerBubble, setBubbleHovered, useCompanionBubble, withdrawBubble, type CompanionBubble } from "./companion-bubble";

type BookCompanionProps = {
  /** 书合着的时候是封面。 */
  closed: boolean;
  page: BookPageDef | undefined;
  diary: DiaryRunState;
  draftLength: number;
  /** 右上角的对话面板开着。 */
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  quiet: boolean;
  setQuiet: (quiet: boolean) => void;
  /** 对话面板合上之后，焦点回到小狗身上。 */
  triggerRef: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
};

/**
 * 小柴：住在书桌右上角。点它摊开一张便签纸说话；它偶尔冒一句气泡，
 * 一页最多一次，说的都是页面上真做得到的事。
 */
export function BookCompanion({ closed, page, diary, draftLength, panelOpen, setPanelOpen, quiet, setQuiet, triggerRef, children }: BookCompanionProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const turn = useBookTurn();
  const bubble = useCompanionBubble();
  const pageKey = closed ? "cover" : page?.id ?? "";
  // 这一页已经有人说过「先不用」，换个页面才重新开口。
  const [dismissed, setDismissed] = useState("");
  const [farewell, setFarewell] = useState("");
  const farewellHere = farewell === pageKey && pageKey !== "";

  const done = diary.finished;
  const failed = diary.failed;
  const news: CompanionBubble | undefined = done && !bubbleRetired(`diary:${done.id}`)
    ? { key: `diary:${done.id}`, text: t("日记整理好了。"), action: { id: "read", label: t("去读读") }, eager: true, linger: 12000 }
    // 此刻页自己会把原因写在输入框下面。
    : failed && pageKey !== "now" && !bubbleRetired(`diary:${failed.id}`)
      ? { key: `diary:${failed.id}`, text: t("这次日记没整理完，原话还留在「此刻」。"), action: { id: "back", label: t("回到此刻") }, eager: true, linger: 12000 }
      : undefined;
  const tip = companionTip({ page: pageKey, tab: page?.tab, draftLength, organizing: diaryInProgress(diary), news, t });
  const blocked = quiet || panelOpen || (!tip?.eager && dismissed === pageKey);

  useEffect(() => { offerBubble(tip, blocked); });
  useEffect(() => () => withdrawBubble(), []);

  useEffect(() => {
    if (!farewellHere) return;
    const timer = window.setTimeout(() => setFarewell(""), 8000);
    return () => window.clearTimeout(timer);
  }, [farewellHere]);

  function go(direction: "forward" | "backward", to: string) {
    if (turn) turn(direction, () => navigate(to)); else navigate(to);
  }
  function dismiss() {
    withdrawBubble();
    setDismissed(pageKey);
  }
  function hush() {
    withdrawBubble();
    setDismissed(pageKey);
    setQuiet(true);
    setFarewell(pageKey);
  }
  function act(id: NonNullable<CompanionBubble["action"]>["id"]) {
    withdrawBubble();
    const diaryPage = diary.finished?.result?.outputPageId;
    if (id === "read" && diaryPage) go("forward", recordLink(diaryPage, "notes"));
    else if (id === "back") go("backward", "/");
    else if (id === "organize") window.dispatchEvent(new Event("organize-draft"));
    else if (id === "ask") openContextAgent({ mode: "auto", view: "compose" });
  }
  // 「值得聊聊」的单页自己带着对话区，点小狗就把光标送到那里。
  const onPage = page?.id === "talk";

  return <>
    <div className={`pal${diaryInProgress(diary) ? " work" : ""}`}>
      {bubble ? <CompanionNote bubble={bubble} dismiss={dismiss} hush={hush} act={act} />
        : farewellHere ? <div className="cbub pin" role="status"><span>{t("好的，之后我只在你找我的时候说话。想让我重新开口，去偏好设置里说一声。")}</span></div> : null}
      <button type="button" className="cbot" ref={triggerRef} aria-label={t("和小柴说话")} title={t("和小柴说话")} aria-expanded={panelOpen && !onPage}
        onClick={() => { if (onPage) document.querySelector<HTMLTextAreaElement>(".talk-dock textarea")?.focus(); else setPanelOpen(!panelOpen); }}>
        <i className="dogshadow" aria-hidden="true" /><i className="dogimg" aria-hidden="true" />
      </button>
    </div>
    {children}
  </>;
}

function CompanionNote({ bubble, dismiss, hush, act }: { bubble: CompanionBubble; dismiss: () => void; hush: () => void; act: (id: "organize" | "read" | "back" | "ask") => void }) {
  const { t } = useI18n();
  const action = bubble.action;
  return <div className="cbub pin" role="status" onMouseEnter={() => setBubbleHovered(true)} onMouseLeave={() => setBubbleHovered(false)}>
    <button type="button" className="bx" aria-label={t("关闭提示")} onClick={dismiss}>×</button>
    <span>{bubble.text}</span>
    <div>
      {action ? <button type="button" className="btn red" onClick={() => act(action.id)}>{action.label}</button> : null}
      <button type="button" className="lk" onClick={dismiss}>{t("先不用")}</button>
      <button type="button" className="lk" onClick={hush}>{t("不再提示")}</button>
    </div>
  </div>;
}

/** 便签纸上的称呼和按钮文字跟着界面语言走。 */
export function companionPaperStyle(t: (key: string) => string): CSSProperties {
  return { "--who-me": `"${t("我")}"`, "--who-chai": `"${t("小柴")}"`, "--send-label": `"${t("说")}"`, "--stop-label": `"${t("停一下")}"` } as CSSProperties;
}
