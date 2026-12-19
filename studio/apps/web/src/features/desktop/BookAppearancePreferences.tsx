import { useId } from "react";
import { HandText, Icon } from "../../shared/ui";
import { useI18n } from "../../shared/i18n";
import { appearanceChoices, appearanceDescriptions, useAppearanceChooser, type AppearanceSwitch } from "./appearance-switch";
import { SheetHeading } from "./sheet-controls";

/**
 * 活页纸上的「外观」页签：两种外观各一张卡片，点一张当场换，不用重启。
 * 盖在主窗口书上的那张活页纸要换到默认外观时，这个窗口得先挪个地方，所以外壳会递进来 leaveSheet；设置窗口里它是单独的一页，不用。
 */
export function BookAppearancePreferences({ leaveSheet }: { leaveSheet?: AppearanceSwitch }) {
  const { t } = useI18n();
  const heading = useId();
  const { appearance, choose, move } = useAppearanceChooser(leaveSheet);

  return <section className="sps-group sap" aria-labelledby={heading}>
    <SheetHeading kind="appearance" id={heading} title={t("外观")} description={t("选一种整个应用的样子。换好立刻生效，不用重启，所有窗口一起换。")} />
    <div className="sap-choices" role="radiogroup" aria-labelledby={heading} data-appearance-choices onKeyDown={move}>
      {appearanceChoices.map((choice) => {
        const checked = choice.value === appearance;
        return <button key={choice.value} type="button" role="radio" aria-checked={checked} tabIndex={checked ? 0 : -1} className={`sap-choice${checked ? " on" : ""}`} data-choice={choice.value} onClick={() => choose(choice.value)}>
          <span className="sap-shot" data-choice={choice.value} aria-hidden="true"><i /><i /><i /></span>
          <span className="sap-text"><b><HandText text={t(choice.name)} /></b><small>{t(appearanceDescriptions[choice.value])}</small></span>
          {checked ? <span className="sap-check" aria-hidden="true"><Icon name="check" size={13} /></span> : null}
        </button>;
      })}
    </div>
  </section>;
}
