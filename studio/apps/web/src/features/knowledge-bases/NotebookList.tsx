import type { VaultInfo } from "@the-way-here/shared";
import { demoLibraryLabel, useI18n } from "../../shared/i18n";
import { SheetHeading } from "../desktop/sheet-controls";

type KnowledgeBaseSummary = VaultInfo["knowledgeBases"][number];

/** 偏好设置里的笔记本：书架上有哪些，正在翻哪一本。可以换一本、新建，或者删掉不要的。 */
export function NotebookList({ vault, disabled, onSwitch, onCreate, onOpenExisting, onDelete }: {
  vault: VaultInfo; disabled: boolean; onSwitch: (id: string) => void; onCreate: () => void; onOpenExisting?: () => void; onDelete: (knowledgeBase: KnowledgeBaseSummary) => void;
}) {
  const { t, locale } = useI18n();
  const libraries = vault.knowledgeBases;
  return <section className="sps-group" aria-labelledby="notebooks-heading">
    <SheetHeading kind="library" id="notebooks-heading" title={t("笔记本")} description={t("每个空间有各自的记录、理解和对话。")} />
    {libraries.map((item) => {
      const current = item.id === vault.knowledgeBaseId;
      const demo = item.id.toLowerCase() === "demo";
      // 放在工作区外面文件夹里的笔记本，在这里只是忘掉，不会删掉文件。
      const external = vault.externalKnowledgeBases?.includes(item.id) ?? false;
      return <div key={item.id} className="srow">
        <span><b>{demoLibraryLabel(item.id, locale, item.name)}{demo ? <small>{t("演示")}</small> : null}</b>{current ? <small>{t("正在翻看")}</small> : null}</span>
        <span className="acts">
          {!current ? <button type="button" className="sbtn" disabled={disabled} onClick={() => onSwitch(item.id)}>{t("打开")}</button> : null}
          {!demo && libraries.length > 1 ? <button type="button" className="sbtn hot" disabled={disabled} onClick={() => onDelete(item)}>{external ? t("从这台 Mac 移除") : t("删除")}</button> : null}
        </span>
      </div>;
    })}
    <div className="acts">
      <button type="button" className="sbtn" onClick={onCreate}>{t("新建一个知识库")}</button>
      {onOpenExisting ? <button type="button" className="sbtn" onClick={onOpenExisting}>{t("打开已有知识库")}</button> : null}
    </div>
  </section>;
}
