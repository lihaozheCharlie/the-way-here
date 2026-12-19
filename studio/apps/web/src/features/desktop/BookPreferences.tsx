import type { KeyboardEvent, ReactNode } from "react";
import { useI18n, type AppLocale } from "../../shared/i18n";
import { usePanelPreference } from "../../shared/use-panel-preference";
import { useDesktopPreference } from "./preferences-store";
import { AiConfiguration, useAgentSelection } from "../collaboration/BookAgentSettings";
import { BookAppUpdatePreferences } from "./BookAppUpdates";
import { StoragePreferences } from "./BookStoragePreferences";
import { PhoneSharingPreferences } from "./BookPhoneSharingPreferences";
import { BookAppearancePreferences } from "./BookAppearancePreferences";
import type { AppearanceSwitch } from "./appearance-switch";
import { HandText } from "../../shared/ui";
import { Sheet, SheetHeading, SheetIcon, SheetSegmented, SheetSwitch } from "./sheet-controls";
import { settingsTabs, settingsTabLabels, type SettingsTab } from "./settings-tabs";

const shortcutKeys = [
  ["搜索与命令", "⌘", "K"], ["随手记", "⌘", "N"],
  ["打开或收起 AI 对话", "⌘", "⌥", "I"], ["独立窗口", "⌘", "↩"],
] as const;
const localeOptions = [{ value: "zh" as const, label: "中文" }, { value: "en" as const, label: "English" }];

/**
 * 偏好设置：摊在桌上的一张活页纸。主窗口里它盖在书上，合上就回到原来那一页；
 * 独立的设置窗口里它自己就是那一页，所以没有合上的叉。
 * 停在哪一页由外壳给：设置窗口里记在地址上，主窗口里它是外壳自己的状态。
 * 盖在主窗口书上的那张要换到默认外观时，这个窗口得先挪个地方（leaveSheet 由外壳给）；设置窗口里它是单独的一页，不用。
 */
export function BookPreferences({ revision, tab, onTabChange, onClose, notebooks, leaveSheet }: { revision: number; tab: SettingsTab; onTabChange: (next: SettingsTab) => void; onClose?: () => void; notebooks?: ReactNode; leaveSheet?: AppearanceSwitch }) {
  const { t, locale, setLocale } = useI18n();
  const [notifications, setNotifications] = useDesktopPreference("desktop.notifications", true);
  const [companionQuiet, setCompanionQuiet] = usePanelPreference("the-way-here.companion-quiet", false);
  const agent = useAgentSelection(revision);
  const tabs = settingsTabs.map((value) => ({ value, label: t(settingsTabLabels[value]) }));

  function moveTab(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
    const current = tabs.findIndex((item) => item.value === tab);
    const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (current + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    event.preventDefault();
    onTabChange(tabs[next]!.value);
    event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=tab]")[next]?.focus();
  }

  return <Sheet title={t("偏好设置")} description={t("调整外观、存储、提醒方式和 AI 助手，让这里更合你的习惯。")} closeLabel={t("关闭偏好设置")} onClose={onClose}>
    <div className="stabs" role="tablist" aria-label={t("偏好设置分类")} onKeyDown={moveTab}>
      {tabs.map((item) => <button key={item.value} type="button" role="tab" className={`stab${tab === item.value ? " on" : ""}`} aria-selected={tab === item.value} tabIndex={tab === item.value ? 0 : -1} onClick={() => onTabChange(item.value)}><HandText text={item.label} /></button>)}
    </div>
    <div className="sbody" role="tabpanel" aria-label={t(settingsTabLabels[tab])}>
      {tab === "general" ? <>
        <section className="sps-group" aria-labelledby="language-heading">
          <SheetHeading kind="language" id="language-heading" title={t("语言")} description={t("界面和演示库的显示语言。你自己的知识库内容不会被翻译。")} />
          <div className="srow"><span><b>{t("语言")}</b></span>
            <SheetSegmented label={t("语言")} value={locale} options={localeOptions.map((option) => ({ ...option, label: option.value === "zh" ? t("中文") : option.label }))} onChange={(next: AppLocale) => setLocale(next)} /></div>
        </section>
        {notebooks}
        <section className="sps-group" aria-labelledby="notification-heading">
          <SheetHeading kind="notification" id="notification-heading" title={t("通知")} description={t("选择什么时候收到提醒。")} />
          <div className="srow"><span><b>{t("Agent 任务完成提醒")}</b><small>{t("任务完成或失败、且应用不在前台时提醒；通知会标明来源模块。")}</small></span>
            <SheetSwitch label={t("Agent 任务完成提醒")} checked={notifications} onChange={setNotifications} /></div>
          <div className="srow"><span><b>{t("小柴主动提示")}</b><small>{t("小柴在右上角偶尔冒出的提示。关闭后只在你找它时说话。")}</small></span>
            <SheetSwitch label={t("小柴主动提示")} checked={!companionQuiet} onChange={(on) => setCompanionQuiet(!on)} /></div>
        </section>
        <section className="sps-group" aria-labelledby="shortcuts-heading">
          <SheetHeading kind="keyboard" id="shortcuts-heading" title={t("键盘快捷键")} description={t("常用操作，随时触达。")} />
          <dl className="skeys">{shortcutKeys.map(([label, ...keys]) => <div key={label}><dt>{t(label)}</dt><dd>{keys.map((key) => <kbd key={key}>{key}</kbd>)}</dd></div>)}</dl>
        </section>
        <BookAppUpdatePreferences />
        <p className="sfoot"><SheetIcon kind="info" size={15} /><span>{window.desktop ? t("生活记录保存在你自己的知识库里，存放位置由你决定。关闭主窗口后，仍可通过菜单栏随手记。") : t("生活记录保存在本地服务所在的电脑上。")} <a href="/privacy" target="_blank" rel="noreferrer">{t("隐私与数据使用")}</a></span></p>
      </> : tab === "appearance" ? <BookAppearancePreferences leaveSheet={leaveSheet} /> : tab === "storage" ? <>
        <StoragePreferences />
        <PhoneSharingPreferences />
      </> : <section className="preferences-ai" aria-labelledby="ai-heading">
        <AiConfiguration id="desktop-agent" agent={agent} heading={<SheetHeading kind="ai" id="ai-heading" title={t("模型与连接")} description={t("选择 AI 服务与思考深度，修改会自动保存并应用到所有 AI 对话。")} />} />
      </section>}
    </div>
  </Sheet>;
}
