import { useId } from "react";
import { Icon } from "../../shared/ui";
import { useI18n } from "../../shared/i18n";
import { PreferenceHeading } from "./PreferenceHeading";
import { appearanceChoices, appearanceDescriptions, useAppearanceChooser } from "./appearance-switch";
import "./appearance-preferences.css";

/** 「外观」页签：两种外观各一张卡片，点一张当场换，不用重启。 */
export function AppearancePreferences() {
  const { t } = useI18n();
  const heading = useId();
  const { appearance, choose, move } = useAppearanceChooser();

  return <section className="preferences-group appearance-preferences" aria-labelledby={heading}>
    <PreferenceHeading kind="appearance" id={heading} title={t("外观")} description={t("选一种整个应用的样子。换好立刻生效，不用重启，所有窗口一起换。")} />
    <div className="appearance-choices" role="radiogroup" aria-labelledby={heading} data-appearance-choices onKeyDown={move}>
      {appearanceChoices.map((choice) => {
        const checked = choice.value === appearance;
        return <button key={choice.value} type="button" role="radio" aria-checked={checked} tabIndex={checked ? 0 : -1} className="appearance-choice" data-choice={choice.value} onClick={() => choose(choice.value)}>
          <span className="appearance-choice-preview" data-choice={choice.value} aria-hidden="true"><i /><i /><i /></span>
          <span className="appearance-choice-text"><b>{t(choice.name)}</b><small>{t(appearanceDescriptions[choice.value])}</small></span>
          {checked ? <span className="appearance-choice-check" aria-hidden="true"><Icon name="check" size={13} /></span> : null}
        </button>;
      })}
    </div>
  </section>;
}
