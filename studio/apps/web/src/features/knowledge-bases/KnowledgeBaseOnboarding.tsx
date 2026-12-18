import { useApi } from "../../shared/use-api";
import { useDismissLayer } from "../../shared/use-dismiss-layer";
import { TextInput } from "../../shared/form-controls";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../../shared/ui";
import { useI18n, tr } from "../../shared/i18n";

/** A library in the iPhone shared location that this Mac has not opened yet. */
export interface SharedLocationLibrary { id: string; name: string; destination: string }

export function DemoKnowledgeBaseNotice({ hasPersonalKnowledgeBase, onCreate, onOpenPersonal }: {
  hasPersonalKnowledgeBase: boolean;
  onCreate: () => void;
  onOpenPersonal: () => void;
}) {
  const { t } = useI18n();
  return <section className={`demo-kb-notice${hasPersonalKnowledgeBase ? " is-established" : ""}`} aria-labelledby="demo-kb-notice-title">
    <div className="demo-kb-notice-mark"><Icon name="library" size={19} /></div>
    <div>
      <strong id="demo-kb-notice-title">{t("先看看我会怎样记住一段生活")}</strong>
      <p>{hasPersonalKnowledgeBase
        ? t("这里是匿名故事，适合随便逛逛。你自己的空间与它完全分开。")
        : t("这里是一段匿名故事。准备好之后，可以建立只属于你的空间；你说过的话不会和演示内容混在一起。")}</p>
    </div>
    <button type="button" className={hasPersonalKnowledgeBase ? "secondary-action" : "primary-action"} onClick={hasPersonalKnowledgeBase ? onOpenPersonal : onCreate}>
      {hasPersonalKnowledgeBase ? t("回到我的空间") : t("开始我的空间")}<Icon name="arrow" size={15} />
    </button>
  </section>;
}

export function CreateKnowledgeBaseDialog({ onClose, onSubmit, onOpenExisting, onOpenShared }: {
  onClose: () => void;
  onSubmit: (name: string) => Promise<void>;
  /** Opens a folder another Mac put a library into; absent where no native picker exists. */
  onOpenExisting?: () => void;
  /** Opens a library the iPhone left in the shared location; absent where the desktop cannot. */
  onOpenShared?: (destination: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(tr("我的 The Way Here"));
  const [pending, setPending] = useState<"creating" | "opening">();
  const busy = Boolean(pending);
  const [error, setError] = useState("");
  const [sharedError, setSharedError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  // Nothing arrives on a failed request, and creating a library never waits on this list.
  const { data: shared } = useApi<{ libraries: SharedLocationLibrary[] }>(onOpenShared ? "/api/storage/shared-libraries" : "");

  const dialogRef = useRef<HTMLElement>(null);
  useDismissLayer(true, onClose, { dismissible: !busy, priority: 1, element: dialogRef });
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    inputRef.current?.focus(); inputRef.current?.select();
    const keyboard = (event: KeyboardEvent) => {
      if(event.key !== "Tab") return;
      const nodes = [...(dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)') || [])];
      const first = nodes[0], last = nodes.at(-1);
      if(event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      if(!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    window.addEventListener("keydown",keyboard);
    return () => { window.removeEventListener("keydown",keyboard); if(previous?.isConnected) previous.focus(); };
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!name.trim()) { setError(tr("请输入空间名称")); inputRef.current?.focus(); return; }
    setPending("creating");
    setError("");
    try {
      await onSubmit(name.trim());
    } catch (reason: any) {
      setPending(undefined);
      setError(reason.message || tr("个人空间暂时无法创建，请稍后再试"));
    }
  }

  async function openShared(destination: string) {
    if (!onOpenShared || busy) return;
    setPending("opening");
    setSharedError("");
    try {
      await onOpenShared(destination);
    } catch (reason) {
      setSharedError((reason instanceof Error && reason.message) || tr("知识库未能打开"));
    } finally {
      setPending(undefined);
    }
  }

  return <div className="kb-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section ref={dialogRef} className="kb-dialog" role="dialog" aria-modal="true" aria-labelledby="kb-dialog-title" aria-describedby="kb-dialog-description">
      <form onSubmit={submit}>
        <header>
          <div className="kb-dialog-symbol"><Icon name="library" size={22} /></div>
          <div><h2 id="kb-dialog-title">{t("新建知识库")}</h2><p id="kb-dialog-description">{t("给这个空间起个名字，之后可以在偏好设置里重命名。")}</p></div>
          <button type="button" className="icon-button" onClick={onClose} disabled={busy} aria-label={t("关闭")}><Icon name="close" size={18} /></button>
        </header>
        <div className="kb-dialog-body">
          <label htmlFor="knowledge-base-name">{t("空间名称")}</label>
          <TextInput ref={inputRef} id="knowledge-base-name" value={name} maxLength={40} disabled={busy} aria-invalid={Boolean(error)} aria-describedby={error ? "knowledge-base-name-error" : undefined} onFocus={(event) => event.currentTarget.select()} onChange={(event) => { setName(event.target.value); setError(""); }} />
          <p>{t("创建后会打开一个空白空间。演示内容不会被复制，你可以从第一句话慢慢开始。")}</p>
          {error ? <div id="knowledge-base-name-error" className="kb-dialog-error" role="alert">{tr(error)}</div> : null}
          {onOpenExisting ? <div className="kb-dialog-existing">
            <p>{t("在另一台 Mac 上已经有知识库？")}</p>
            <button type="button" className="secondary-action" disabled={busy} onClick={onOpenExisting}>{t("打开已有知识库")}</button>
          </div> : null}
          {shared?.libraries.length ? <div className="kb-dialog-shared">
            <p>{t("iPhone 共享位置里的知识库")}</p>
            <ul className="kb-dialog-shared-list">
              {shared.libraries.map((library) => <li key={`${library.destination}/${library.id}`}>
                <span className="kb-dialog-shared-name">{library.name}</span>
                <button type="button" className="secondary-action" disabled={busy} onClick={() => void openShared(library.destination)}>{t("打开")}</button>
              </li>)}
            </ul>
            {sharedError ? <div className="kb-dialog-error" role="alert">{tr(sharedError)}</div> : null}
          </div> : null}
        </div>
        <footer>
          <button type="button" className="secondary-action" onClick={onClose} disabled={busy}>{t("取消")}</button>
          <button className="primary-action" disabled={busy}>{pending === "creating" ? t("正在准备…") : t("创建并开始")}</button>
        </footer>
      </form>
    </section>
  </div>;
}
