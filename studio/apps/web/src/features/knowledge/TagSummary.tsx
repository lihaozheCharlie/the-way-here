import { useDemoLabels } from "../../shared/i18n";

/**
 * 页面上摆出来的主题标签。wiki/ 开头的是归类标记，分类名已经写在标题上面；来源/、类型/ 开头的是页面的来历和种类；
 * 「分类/本页标题」只是这一页自己的归类。这三种都不是主题，不占格子。
 */
export function shownTags(tags: string[], title = ""): string[] {
  return tags.filter((tag) => !/^(wiki|来源|类型)\//.test(tag) && tag.slice(tag.lastIndexOf("/") + 1) !== title);
}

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
