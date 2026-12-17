import { useEffect, useRef, useState } from "react";
import { dreamTitle, type DreamRun } from "@the-way-here/shared";
import { BookOverlay } from "../../shared/book/BookOverlay";
import { tr, useI18n } from "../../shared/i18n";
import { dreamDay } from "./dream-model";

/** 删除梦之前的一张确认纸：写明删的是哪一个、删了找不回来。打开时焦点落在「取消」上。 */
/** 够认出删的是哪一个梦的那几样：列表里的一行和打开着的梦都拿得出来。 */
export type DeletableDream = Pick<DreamRun, "id" | "status" | "point" | "title" | "createdAt">;

export function DreamDeleteSheet({ run, onClose, onConfirm }: { run: DeletableDream; onClose: () => void; onConfirm: () => Promise<void> }) {
  const { t } = useI18n();
  const cancel = useRef<HTMLButtonElement>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  // BookOverlay 打开时把焦点放在「合上」上；这张纸是它的上层，效果排在后面，焦点改落在「取消」。
  useEffect(() => { cancel.current?.focus(); }, []);
  const close = () => { if (!deleting) onClose(); };
  async function confirm() {
    if (deleting) return;
    setDeleting(true); setError("");
    try { await onConfirm(); onClose(); }
    catch (reason) { setDeleting(false); setError(reason instanceof Error ? reason.message : String(reason) || t("暂时无法删除，请稍后再试")); }
  }
  return <BookOverlay title={tr("删除这个梦境？")} note={tr(run.status === "queued" || run.status === "running" ? "这次推演会停止，梦境档案将从本机删除。" : "梦境档案将从本机删除。")} onClose={close}
    footer={<>
      <button type="button" className="btn" ref={cancel} disabled={deleting} onClick={close}>{t("取消")}</button>
      <button type="button" className="btn red" disabled={deleting} onClick={() => void confirm()}>{deleting ? t("正在删除…") : t("确认删除")}</button>
    </>}>
    <p><b>{dreamTitle(run)}</b>{tr("　")}{dreamDay(run.createdAt)}</p>
    <p>{t("此操作无法撤销。")}</p>
    {error && <p className="err" role="alert">{tr(error)}</p>}
  </BookOverlay>;
}
