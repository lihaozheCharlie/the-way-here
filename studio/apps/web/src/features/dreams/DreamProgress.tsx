import type { DreamRun } from "@the-way-here/shared";
import { BookPage } from "../../shared/book/BookPage";
import { tr, useI18n } from "../../shared/i18n";
import { DreamFork } from "./BookDreamDetail";
import { dreamActive, dreamFinished, dreamStatuses, dreamTitle } from "./dream-model";

const phases = [["ground", "钉住 T，封存当时的资料"], ["plan", "规划不同的选择"], ["analyze", "推演各条路径"], ["calibrate", "沿实际选择盲推，用于回测"], ["review", "回到真实时间线核对并整理结果"]] as const;

export function DreamProgress({ run, busy, cancel, resume, again, alert, navigate, remove, overlay }: {
  run: DreamRun; busy: boolean; cancel: () => void; resume: () => void; again: () => void;
  alert?: React.ReactNode; navigate: (to: string) => void; remove?: () => void; overlay?: React.ReactNode;
}) {
  const { t } = useI18n();
  const active = dreamActive(run);
  const steps = phases.filter(([phase]) => phase !== "calibrate" || !!run.point.actualChoice && run.environment?.after !== 0)
    .map(([phase, label]) => [phase, phase === "review" && run.environment?.after === 0 ? "整理未核对的推演" : label] as const);
  const index = steps.findIndex(([phase]) => run.phase === phase);
  const updates = run.updates?.slice(-4) ?? [];
  return <BookPage page="dprog" title={t(active ? "正在入梦" : dreamStatuses[run.status])} sub={dreamTitle(run)} overlay={overlay}>
    <div className="wr">
      {alert}
      <div className="prog">
        {active && <p className="pencil-note">{run.progress?.total
          ? t("推演 ${total} 条假如，再核对能查到的记录。", { total: run.progress.total }) : t("正在还原当时的处境。")}</p>}
        <DreamFork animate={active} count={(run.progress?.total ?? run.point.alternatives?.length ?? 2) + 1} />
        <ol className="phs" aria-label={t("入梦进度")}>
          {steps.map(([phase, label], i) => {
            const state = i === index && active ? "active" : i < index || dreamFinished(run) ? "done" : "wait";
            return <li key={phase} data-s={state} aria-current={state === "active" ? "step" : undefined}>
              <span aria-hidden="true" />
              <div>{t(label)}
                {phase === "ground" && run.environment && <small>{t("${count} 条入梦前资料", { count: run.environment.before })}</small>}
                {phase === "review" && !!run.environment?.after && <small>{t("${count} 条入梦后资料可供核对", { count: run.environment.after })}</small>}
                {phase === "analyze" && run.progress && <small>{t("已完成 ${finished} / ${total} 条", { finished: run.progress.finished, total: run.progress.total })}</small>}
              </div>
            </li>;
          })}
        </ol>
        {run.error && <p className="book-note" role="status">{tr(run.error)}</p>}
        {!!updates.length && <div className="ups">
          <div className="pencil-note">{t("梦的片段")}</div>
          {updates.map(({ label, text }, i) => <p key={i}><b>{label}</b>{t("　")}{text}</p>)}
        </div>}
        <div className="dact">
          <button type="button" className="btn" onClick={() => navigate("/dreams")}>{active ? t("离开去做别的，醒了通知我") : t("返回梦境")}</button>
          {active && <button type="button" className="btn" disabled={busy} onClick={cancel}>{t("停止做梦")}</button>}
          {run.resumable && <button type="button" className="btn" disabled={busy} onClick={resume}>{t("继续核对")}</button>}
          {!active && !run.report && <button type="button" className="btn" disabled={busy} onClick={again}>{t("重新入梦")}</button>}
          {!active && run.report && <button type="button" className="btn red" onClick={() => navigate(`/dreams/${run.id}`)}>{t("醒来")}</button>}
          {remove && <button type="button" className="lk sm" onClick={remove}>{t("删除梦境")}</button>}
        </div>
      </div>
    </div>
  </BookPage>;
}
