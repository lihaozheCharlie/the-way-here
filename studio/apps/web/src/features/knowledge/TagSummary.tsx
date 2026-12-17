import { useDemoLabels } from "../../shared/i18n";
import { shownTags } from "./BookInsight";

/** 一串主题标签：只摆页面上该摆的那几种（见 shownTags），多的折进「+N」，点开才列出来。 */
export function TagSummary({ tags, title = "", limit = 3 }: { tags: string[]; title?: string; limit?: number }) {
  const demo = useDemoLabels();
  const uniqueTags = shownTags([...new Set(tags)], title);
  return <div className="digest-tags">
    {uniqueTags.slice(0, limit).map((tag) => <span key={tag} className="chip">{demo.tag(tag)}</span>)}
    {uniqueTags.length > limit && <details>
      <summary className="chip">+{uniqueTags.length - limit}</summary>
      <div>{uniqueTags.slice(limit).map((tag) => <span key={tag} className="chip">{demo.tag(tag)}</span>)}</div>
    </details>}
  </div>;
}
