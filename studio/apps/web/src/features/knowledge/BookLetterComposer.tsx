import { useState, type ReactNode } from "react";
import type { LifeStageView, ReasoningLens } from "@the-way-here/shared";
import { BookOverlay } from "../../shared/book/BookOverlay";
import { useDemoLabels } from "../../shared/i18n";
import { tr } from "../../shared/i18n";

export type LetterRequestStage = {
  title: string;
  range?: string;
  pageId?: string;
  summary?: string;
  related?: {
    events: import("@the-way-here/shared").WikiPageSummary[];
    people: import("@the-way-here/shared").WikiPageSummary[];
    places: import("@the-way-here/shared").WikiPageSummary[];
    systems: import("@the-way-here/shared").WikiPageSummary[];
    letters: import("@the-way-here/shared").WikiPageSummary[];
  };
};
export type LetterRequest = { stage?: LetterRequestStage; lens?: { name: string; attention?: string }; focus?: string; description?: string };

/** 「理查德·费曼」这类名字按姓称呼。 */
export function lensSurname(displayName: string): string {
  const segments = displayName.split("·");
  return segments.length > 1 ? segments.at(-1)!.trim() : displayName;
}

export function lensInitial(displayName: string): string {
  const surname = lensSurname(displayName);
  return surname.split(/\s+/).at(-1)?.slice(0, 1) || surname.slice(0, 1);
}

function lensSummary(lens: ReasoningLens): string {
  return tr(lens.attention).split(/[。；;.]/)[0]?.replace(/。$/, "") ?? "";
}

/** 主动写一封：一张盖在页面上的信纸，填空引导或自由描述，交给写信任务去写。 */
export function BookLetterComposer({ stages, lenses, onClose, onSubmit }: {
  stages: LifeStageView[];
  lenses: ReasoningLens[];
  onClose: () => void;
  onSubmit: (request: LetterRequest) => void;
}) {
  const demo = useDemoLabels();
  const [mode, setMode] = useState<"guided" | "free">("guided");
  const [picker, setPicker] = useState<"stage" | "lens" | null>(null);
  const [stage, setStage] = useState<LifeStageView>();
  const [lens, setLens] = useState<ReasoningLens>();
  const [focus, setFocus] = useState("");
  const [description, setDescription] = useState("");
  const [customStage, setCustomStage] = useState("");
  const [customLens, setCustomLens] = useState("");

  const chosenStage: LetterRequestStage | undefined = stage ? {
    title: stage.page.title,
    range: stage.range,
    pageId: stage.page.id,
    summary: stage.focus,
    related: { events: stage.relatedEvents, people: stage.relatedPeople, places: stage.relatedPlaces, systems: stage.relatedSystems, letters: stage.relatedLetters },
  } : customStage.trim() ? { title: customStage.trim() } : undefined;
  const chosenLens = lens ? { name: lens.displayName, attention: lens.attention } : customLens.trim() ? { name: customLens.trim() } : undefined;
  const ready = mode === "guided" ? Boolean(chosenStage) : description.trim().length > 6;
  const stageName = chosenStage ? `${demo.title(chosenStage.title)}${chosenStage.range && chosenStage.range !== "待补充" ? tr("（${range}）", { range: chosenStage.range }) : ""}` : "";
  const lensName = chosenLens ? tr(chosenLens.name) : "";

  const blank = (key: "stage" | "lens", label: ReactNode, filled: boolean) => <button type="button" className={`blank${filled ? "" : " unfilled"}`} aria-expanded={picker === key} onClick={() => setPicker(picker === key ? null : key)}>{label} ▾</button>;

  return <BookOverlay className="cmp" title={tr("主动写一封回信")} note={tr("选一段经历，视角可以由写信时自动选择。回信会依据已有材料来写。")} onClose={onClose}
    footer={<>
      <button type="button" className="btn" onClick={onClose}>{tr("取消")}</button>
      <button type="button" className="btn red" disabled={!ready} onClick={() => {
        if (!ready) return;
        onSubmit(mode === "guided" ? { stage: chosenStage, lens: chosenLens, focus: focus.trim() } : { description: description.trim() });
      }}>{tr("生成回信")}</button>
    </>}>
    <div className="lt sm" role="group" aria-label={tr("写信方式")}>
      <button type="button" className={mode === "guided" ? "on" : ""} aria-pressed={mode === "guided"} onClick={() => { setMode("guided"); setPicker(null); }}>{tr("填空引导")}</button>
      <button type="button" className={mode === "free" ? "on" : ""} aria-pressed={mode === "free"} onClick={() => { setMode("free"); setPicker(null); }}>{tr("自由描述")}</button>
    </div>
    {mode === "guided" ? <>
      <div className="sent">{tr("对我")} {blank("stage", stageName || tr("选择一个阶段"), Boolean(stageName))} {tr("的经历，以")} {blank("lens", lensName || tr("自动选择视角"), Boolean(lensName))} {tr("写一封回信，重点想读到 ")}
        <input className="inl" aria-label={tr("关注点（选填）")} placeholder={tr("哪个感受或决定（选填）")} value={focus} onChange={(event) => setFocus(event.target.value)} />{tr("。")}
      </div>
      <p className="mh">{tr("关注点可以留空，写信时会从这段经历里寻找值得回应的事。")}</p>
      {picker === "stage" ? <div className="pk">
        <div className="pencil-note">{tr("人生轨迹中的阶段，或描述一段经历")}</div>
        <div className="pkg">{stages.map((item) => <button key={item.page.id} type="button" className={`mi${stage?.page.id === item.page.id ? " on" : ""}`} aria-pressed={stage?.page.id === item.page.id} onClick={() => { setStage(item); setCustomStage(""); setPicker(null); }}>
          <span><b>{demo.title(item.page.title)}</b><small>{item.range === "待补充" ? tr("待补充") : item.range}</small></span>
        </button>)}</div>
        <div className="pki"><input aria-label={tr("描述一段经历")} placeholder={tr("例如：刚辞职、搬到新城市的那段经历")} value={customStage} onChange={(event) => { setCustomStage(event.target.value); setStage(undefined); }} />
          <button type="button" className="btn" disabled={!customStage.trim()} onClick={() => setPicker(null)}>{tr("使用这段经历")}</button></div>
      </div> : null}
      {picker === "lens" ? <div className="pk">
        <div className="pencil-note">{tr("视角（选填），默认依据这段经历自动选择")}</div>
        <div className="pkg">
          <button type="button" className={`mi${!chosenLens ? " on" : ""}`} aria-pressed={!chosenLens} onClick={() => { setLens(undefined); setCustomLens(""); setPicker(null); }}>
            <span className="av">✦</span><span><b>{tr("自动选择")}</b><small>{tr("根据这段经历，选择合适的视角")}</small></span>
          </button>
          {lenses.map((item) => <button key={item.id} type="button" className={`mi${lens?.id === item.id ? " on" : ""}`} aria-pressed={lens?.id === item.id} onClick={() => { setLens(item); setCustomLens(""); setPicker(null); }}>
            <span className="av">{lensInitial(tr(item.displayName))}</span><span><b>{tr(item.displayName)}</b><small>{lensSummary(item)}</small></span>
          </button>)}
        </div>
        <div className="pki"><input aria-label={tr("自定义视角")} placeholder={tr("自定义视角")} value={customLens} onChange={(event) => { setCustomLens(event.target.value); setLens(undefined); }} />
          <button type="button" className="btn" disabled={!customLens.trim()} onClick={() => setPicker(null)}>{tr("使用这个视角")}</button></div>
      </div> : null}
    </> : <div className="fr">
      <label htmlFor="letter-free-description">{tr("说说你想收到怎样的回信")}</label>
      <textarea id="letter-free-description" placeholder={tr("例如：写一封关于我刚辞职那段时间的信，帮我看看当时在担心什么。")} value={description} onChange={(event) => setDescription(event.target.value)} />
      <p className="mh">{tr("请说清想回看的经历；视角与关注点可以不写，拿不准的地方会先在对话中向你确认。")}</p>
    </div>}
  </BookOverlay>;
}
