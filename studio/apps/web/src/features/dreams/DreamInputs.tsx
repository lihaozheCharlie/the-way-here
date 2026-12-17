import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import type { DreamEnvironment, DreamHorizon, DreamPointCandidate, DreamPointDescription, DreamPointInput } from "@the-way-here/shared";
import { Link } from "react-router-dom";
import { BookPage } from "../../shared/book/BookPage";
import { dateRange, pointKey } from "./dream-model";
import { useI18n } from "../../shared/i18n";

/** 服务器拒绝时的那句话，和可以接着做的事（例如「聊聊这段」）。 */
export type Failure = { message: string; action?: React.ReactNode };

/** 错误句排在操作按钮上方。表单比看得见的范围长时，一有错误就滚到表单末尾，错误句和按钮一起露出来。 */
function useScrollToFailure(form: React.RefObject<HTMLFormElement | null>, error: string, failure?: Failure) {
  const failed = Boolean(error || failure);
  useLayoutEffect(() => { if (failed) form.current?.scrollTo({ top: form.current.scrollHeight }); }, [form, failed]);
}

export function DescribeDream({ initial, initialDate, scenario, busy, save, failure }: {
  initial: string; initialDate?: string; scenario?: string; busy: boolean; save: (description: DreamPointDescription, enter: boolean) => void; failure?: Failure;
}) {
  const { t } = useI18n();
  const [title, setTitle] = useState(initial);
  const [when, setWhen] = useState(initialDate ?? "");
  const [actualChoice, setActualChoice] = useState("");
  const [aftermath, setAftermath] = useState("");
  const [situation, setSituation] = useState("");
  const [error, setError] = useState("");
  const decisionAt = dateRange(when);
  const form = useRef<HTMLFormElement>(null);
  useScrollToFailure(form, error, failure);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (when.trim() && !decisionAt) { setError("请填写年份、年月、日期或有效的日期区间。"); return; }
    if (!title.trim()) return;
    setError("");
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    save({ title, decisionAt, situation, actualChoice, aftermath }, submitter?.value === "enter");
  }
  return <BookPage page="ddesc" title={t("描述一个入梦点")} sub={t("从你记得的那个时刻说起。下面三个问题，答得出来就答。")}>
    <div className="wr">
      <div className="fcols">
        <form className="flds scroll" onSubmit={submit} ref={form}>
          {scenario && <p className="note">{t("承接上一版的假设情境。")}{scenario}</p>}
          <label>{t("你想回到哪个时刻？")}<textarea required rows={2} maxLength={300} value={title} onChange={e => setTitle(e.target.value)} placeholder={t("例如：大四那年，我放弃了保研，直接去工作")} /></label>
          <label>{t("1 · 大概是什么时候？")}<input value={when} onChange={e => setWhen(e.target.value)} placeholder={t("例如：2018-06 至 2018-08")} /><small>{t("记得年月就可以，入梦前再确认时间。")}</small></label>
          <label>{t("2 · 你当时实际选了什么？")}<input maxLength={1200} value={actualChoice} onChange={e => setActualChoice(e.target.value)} /></label>
          <label>{t("3 · 之后发生了哪些大事？")}<textarea rows={2} maxLength={2400} value={aftermath} onChange={e => setAftermath(e.target.value)} placeholder={t("可以写下年份和发生的事")} /></label>
          <label>{t("当时的处境（可选）")}<textarea rows={2} maxLength={2400} value={situation} onChange={e => setSituation(e.target.value)} /></label>
          {error ? <p className="err" role="alert">{t(error)}</p> : failure && <p className="err" role="alert">{failure.message}{failure.action}</p>}
          <div className="dact"><button type="submit" className="btn" disabled={busy}>{t("保存为入梦点")}</button>
            <button type="submit" className="btn red" value="enter" disabled={busy}>{t("保存并入梦")}</button></div>
        </form>
        <aside className="meter">
          <div className="h2">{t("这个梦能拿到多少环境")}</div>
          {[[title.trim(), "描述了这个时刻"], [decisionAt, "给出了入梦时间"], [actualChoice.trim(), "知道你当时选了什么"], [aftermath.trim(), "有后续的真实时间点"]].map(([on, label]) =>
            <p key={String(label)}><span className={on ? "ck on" : "ck"} aria-label={on ? t("已填写") : t("待补充")}></span>{t(String(label))}</p>)}
          <p className="conf">{t("可信度上限")}{t("　")}<b>{t(decisionAt && actualChoice.trim() && aftermath.trim() ? "中" : "中低")}</b></p>
          <p className="note">{t("依据主要来自你的自述。补上后来发生的事，可以帮助核对梦境。")}</p>
        </aside>
      </div>
    </div>
  </BookPage>;
}

type Alternative = { text: string; chosen: boolean; from: string };

/** 入梦准备页页眉上的几件事，从入梦点目录进来时才有：这一条留不留（收藏、忽略），回到它的原始依据或原对话。 */
export function PointTools({ point, preference, busy, prefer, peek }: {
  point: DreamPointCandidate; preference?: "saved" | "ignored" | null; busy: boolean;
  prefer: (key: string, preference: "saved" | "ignored" | null) => void; peek: (pageId: string) => void;
}) {
  const { t } = useI18n();
  const key = pointKey(point.source);
  const sourcePageId = "pageId" in point.source ? point.source.pageId : undefined;
  return <>
    {preference === "ignored" ? <button type="button" disabled={busy} onClick={() => prefer(key, null)}>{t("恢复入梦点")}</button>
      : <button type="button" disabled={busy} aria-pressed={preference === "saved"} onClick={() => prefer(key, preference === "saved" ? null : "saved")}>{preference === "saved" ? t("取消收藏入梦点") : t("收藏入梦点")}</button>}
    {preference !== "ignored" && point.source.kind !== "self-described" && <button type="button" disabled={busy} onClick={() => prefer(key, "ignored")}>{t("这不是分岔，忽略")}</button>}
    {sourcePageId && <button type="button" onClick={() => peek(sourcePageId)}>{t("查看原始依据")}</button>}
    {point.source.kind === "conversation" && <Link to={`/conversation?detached=true&run=${encodeURIComponent(point.source.pointId)}`}>{t("查看原对话")}</Link>}
  </>;
}

export function PrepareDream({ point, initial, environment, busy, start, inspect, recommend, correcting, failure, cancel, tools, overlay }: {
  point: DreamPointCandidate; initial?: DreamPointInput; environment?: DreamEnvironment; busy: boolean; correcting?: boolean;
  start: (input: DreamPointInput) => void; inspect: (input: DreamPointInput) => Promise<DreamEnvironment>;
  recommend: (input: DreamPointInput, signal: AbortSignal) => Promise<string[]>; failure?: Failure; cancel: () => void;
  tools?: React.ReactNode; overlay?: React.ReactNode;
}) {
  const { t } = useI18n();
  const initialDate = initial?.decisionAt ?? point.suggestedDecisionAt;
  const [earliest, setEarliest] = useState(initialDate?.earliest ?? "");
  const [latest, setLatest] = useState(initialDate?.latest ?? "");
  const [editing, setEditing] = useState(!initialDate);
  const [situation, setSituation] = useState(initial?.situation ?? point.notes?.situation ?? "");
  const [actualChoice, setActual] = useState(initial?.actualChoice ?? point.notes?.actualChoice ?? environment?.actualChoice ?? "");
  const [aftermath, setAftermath] = useState(initial?.aftermath ?? point.notes?.aftermath ?? "");
  const [horizon, setHorizon] = useState<DreamHorizon>(initial?.horizon ?? "now");
  const [supplement, setSupplement] = useState(initial?.supplement ?? "");
  const base = initial?.alternatives?.length ? initial.alternatives : environment?.suggestions?.length ? environment.suggestions
    : point.source.kind === "self-described" && /^如果/.test(point.title) ? [point.title.slice(0, 240)] : [];
  const [options, setOptions] = useState<Alternative[]>(base.map(text => ({ text, chosen: true, from: initial ? "上一版梦境" : "入梦点提供的线索" })));
  const [added, setAdded] = useState("");
  const [automatic, setAutomatic] = useState(!initial?.alternatives?.length && base.length < 2);
  // 错误跟着引起它的操作走：推荐的挨着「推荐几个假如」，添加的挨着「添加」，其余（入梦前的确认、服务器拒绝）在操作按钮上方。
  const [recommendError, setRecommendError] = useState("");
  const [addError, setAddError] = useState("");
  const [error, setError] = useState("");
  const [recommending, setRecommending] = useState(false);
  const [recommendationStatus, setRecommendationStatus] = useState("");
  const picked = options.filter(option => option.chosen);
  const count = picked.length;
  const [coverage, setCoverage] = useState(environment);
  const inspectRef = useRef(inspect);
  const recommendation = useRef<AbortController | undefined>(undefined);
  const supplementInput = useRef<HTMLTextAreaElement>(null);
  const form = useRef<HTMLFormElement>(null);
  useScrollToFailure(form, error, failure);
  inspectRef.current = inspect;
  useEffect(() => {
    const end = latest || earliest;
    if (!earliest || end < earliest) { setCoverage(undefined); return; }
    let current = true;
    const timer = setTimeout(() => {
      void inspectRef.current({ ...point.source, decisionAt: { earliest, latest: end }, situation, aftermath, horizon, supplement }).then(result => {
        if (current) setCoverage(result);
      }).catch(() => { if (current) setCoverage(undefined); });
    }, 250);
    return () => { current = false; clearTimeout(timer); };
  }, [earliest, latest, point.source, situation, aftermath, horizon, supplement]);
  useEffect(() => () => recommendation.current?.abort(), [earliest, latest, situation, actualChoice]);
  useEffect(() => {
    if (!correcting) return;
    const frame = requestAnimationFrame(() => supplementInput.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [correcting]);
  const decisionAt = earliest && (latest || earliest) >= earliest ? { earliest, latest: latest || earliest } : undefined;
  const confidence = coverage ? !coverage.before || !coverage.after ? "中低" : coverage.before >= 3 && coverage.after >= 3 && actualChoice.trim() ? "较高" : "中" : undefined;
  const input = (): DreamPointInput => ({
    ...point.source, decisionAt, situation, actualChoice, aftermath, horizon, supplement,
    question: initial?.question, scenario: initial?.scenario ?? point.notes?.scenario, reviewFocus: initial?.reviewFocus,
  });

  async function suggest() {
    if (!decisionAt) { setEditing(true); setRecommendError("请先确认入梦时间。"); return; }
    const controller = new AbortController();
    recommendation.current = controller;
    setRecommending(true);
    setRecommendationStatus("");
    setRecommendError("");
    try {
      const suggestions = await recommend(input(), controller.signal);
      if (controller.signal.aborted) return;
      setOptions(current => {
        let chosen = automatic ? Math.min(current.length, 2) : current.filter(option => option.chosen).length;
        const newOptions = suggestions.filter(text => !current.some(option => option.text === text));
        return [...current, ...newOptions.map(text => ({ text, chosen: chosen++ < 2, from: "根据入梦时的资料推荐" }))];
      });
      if (suggestions.length) setAutomatic(false);
      setRecommendationStatus(suggestions.length ? "可以勾选想梦见的假如。" : "这次没有找到可推荐的备选，可以自己添加。");
    } catch (reason) {
      if (!controller.signal.aborted) setRecommendError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (recommendation.current === controller) setRecommending(false);
    }
  }

  function add() {
    const text = added.trim();
    if (!text) return;
    if (options.some(option => option.text === text)) { setAddError("已经添加了这个假如。"); return; }
    setAddError("");
    setOptions(current => [...current, { text, chosen: count < 3, from: "你添加的" }]);
    setAutomatic(false); setAdded("");
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (!decisionAt) { setError("请确认入梦时间。"); setEditing(true); return; }
    if (!count && !automatic) { setError("至少选一个假如，或让梦境建议。"); return; }
    start({ ...input(), alternatives: automatic ? undefined : picked.map(option => option.text) });
  }
  return <BookPage page="dprep" title={t("入梦准备")} sub={point.title} tools={tools} overlay={overlay}>
    <div className="wr">
      <div className="fcols">
        <form className="flds scroll" onSubmit={submit} ref={form}>
          <section>
            <h4><span>1</span>{t("入梦点 T")} <small>{decisionAt?.earliest ?? t("待确认")}{decisionAt && decisionAt.latest !== decisionAt.earliest ? " " + t("至 ${date}", { date: decisionAt.latest }) : ""}</small></h4>
            {!editing && situation && <p>{situation}</p>}
            {!editing && !situation && point.reason && <p>{point.reason}</p>}
            {editing && <div className="dream-prep-fields">
              <div className="two2">
                <label>{t("开始日期")}<input type="date" required value={earliest} onChange={e => setEarliest(e.target.value)} /></label>
                <label>{t("结束日期")}<input type="date" min={earliest} value={latest} onChange={e => setLatest(e.target.value)} /></label>
              </div>
              <small>{t("记得具体日期就填同一天。只记得范围时，会以范围起点封存当时的资料。")}</small>
              <label>{t("当时的处境")}<textarea rows={2} value={situation} maxLength={2400} onChange={e => setSituation(e.target.value)} /></label>
            </div>}
            <button type="button" className="lk sm" onClick={() => setEditing(!editing)}>{editing ? t("收起修改") : t("我记得不太一样，修改")}</button>
          </section>
          <section>
            <h4><span>2</span>{t("你实际选了")} <small>{t("用于对照和回测")}</small></h4>
            <textarea rows={2} aria-label={t("实际选择")} value={actualChoice} onChange={e => setActual(e.target.value)} maxLength={1200} placeholder={t("补充你当时实际做的选择（可选）")} />
          </section>
          <section>
            <h4><span>3</span>{t("想梦见的另一种选择")} <small>{t("最多 3 条")}</small></h4>
            {options.map(option => <label className="opt" key={option.text}>
              <input type="checkbox" checked={option.chosen && !automatic} disabled={!automatic && !option.chosen && count >= 3} onChange={() => {
                setOptions(current => current.map(item => item === option ? { ...item, chosen: automatic || !item.chosen } : automatic ? { ...item, chosen: false } : item));
                setAutomatic(false);
              }} /><span><b>{option.text}</b><small>{t(option.from)}</small></span>
            </label>)}
            <div className="recr">
              <button type="button" className="btn" disabled={recommending || busy} onClick={() => void suggest()}>{recommending ? t("正在寻找备选…") : t("推荐几个假如")}</button>
              <label><input type="checkbox" checked={automatic} onChange={e => setAutomatic(e.target.checked)} /> {t("入梦时自动规划")}</label>
            </div>
            {recommendError && <p className="err" role="alert">{t(recommendError)}</p>}
            {recommendationStatus && <p className="note" role="status">{t(recommendationStatus)}</p>}
            <div className="addr"><input aria-label={t("自己加一个假如")} placeholder={t("自己加一个：如果当时……")} value={added} maxLength={240}
              onChange={e => setAdded(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); add(); } }} />
              <button type="button" className="btn" disabled={!added.trim()} onClick={add}>{t("添加")}</button></div>
            {addError && <p className="err" role="alert">{t(addError)}</p>}
          </section>
          <section>
            <h4><span>4</span>{t("梦多远")}</h4>
            <div className="lt sm">{([["one-year", "到 T 之后 1 年"], ["three-years", "到 T 之后 3 年"], ["now", "一直到现在"]] as const).map(([key, label]) =>
              <button type="button" key={key} className={horizon === key ? "on" : ""} aria-pressed={horizon === key} onClick={() => setHorizon(key)}>{t(label)}</button>)}</div>
            {coverage?.until && <p className="note">{t("推演到 ${date}。现实记录用于核对这段时间。", { date: coverage.until })}</p>}
          </section>
          <section>
            <h4><span>5</span>{t("补充你记得的")} <small>{t("可选")}</small></h4>
            {initial?.reviewFocus && <p className="note">{t("请重新核对这一处：")}{initial.reviewFocus}</p>}
            <textarea ref={supplementInput} aria-label={t("补充你记得的")} rows={3} maxLength={2400} value={supplement} onChange={e => setSupplement(e.target.value)} placeholder={t("当时的顾虑、想补充或纠正的地方……")} />
            <label>{t("后来实际发生的事")}<textarea rows={2} maxLength={2400} value={aftermath} onChange={e => setAftermath(e.target.value)} placeholder={t("记得日期的话，可以一起填上")} /></label>
          </section>
          {error ? <p className="err" role="alert">{t(error)}</p> : failure && <p className="err" role="alert">{failure.message}{failure.action}</p>}
          <div className="dact sticky">
            {confidence === "中低" && <button type="button" className="lk sm" onClick={() => supplementInput.current?.focus()}>{t("补充你记得的")}</button>}
            <small>{t("可以离开，醒来后会通知你")}</small>
            <button type="button" className="btn" onClick={cancel}>{t("取消")}</button>
            <button type="submit" className="btn red" disabled={busy || recommending || (!count && !automatic)}>{busy ? t("正在入梦…") : t("入梦")}</button>
          </div>
        </form>
        <aside className="meter">
          <div className="h2">{t("这次梦能拿到的环境")}</div>
          {coverage ? <><p>{t("入梦前的有日期记录")}{t("　")}<b>{coverage.before}</b></p><p>{t("入梦后的有日期记录")}{t("　")}<b>{coverage.after}</b></p></>
            : <p>{t("确认日期后可查看资料范围。")}</p>}
          <p>{t("实际选择")}{t("　")}<b>{t(actualChoice ? "已补充" : "待核对")}</b></p>
          {confidence && <p className="conf">{t("可信度上限")}{t("　")}<b>{t(confidence)}</b></p>}
          {coverage && !coverage.after && <p className="note">{t("这段时间暂无后续记录。这次会保留推演，节点标为无法验证。")}</p>}
          <p className="note">{automatic ? t("由梦境规划备选路径。") : t("现实对照 + ${count} 条假如", { count })}<br />{t("推演使用当时的信息，后续资料用来核对。")}</p>
        </aside>
      </div>
    </div>
  </BookPage>;
}

