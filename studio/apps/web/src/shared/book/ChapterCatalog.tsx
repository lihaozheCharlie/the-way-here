import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { ColumnPager } from "./paging";
import { bookPageById, type BookPageId } from "./registry";
import { PagerMore } from "./BookPage";

/** 目录里的一行：名字，名字后面的小注，再往下一行说明。给了 to 就是个链接；pick 用来自己决定怎么翻过去。 */
export type CatalogEntry = {
  key: string;
  label: ReactNode;
  meta?: ReactNode;
  note?: ReactNode;
  /** 缩进一层的子条目。 */
  small?: boolean;
  /** 书里的哪一页：行尾写它的页码。 */
  page?: BookPageId;
  to?: string;
  pick?: () => void;
  active?: boolean;
  /** 指在这一行上时显示的一句话，比如它来自哪个文件。 */
  title?: string;
};

export type CatalogGroup = { key: string; heading?: ReactNode; note?: ReactNode; entries: CatalogEntry[] };

/** useColumnPager 返回的三样：分栏容器、分栏本身、翻到第几栏。长目录传进来，一行放不下就翻页。 */
export type CatalogPager = [React.RefObject<HTMLDivElement | null>, React.RefObject<HTMLDivElement | null>, ColumnPager];

/**
 * 书里的目录。总目录和各章、各小节的目录都是它：一条一行，名字后跟一段点线，行尾是页码或小注。
 * 传了 pager 就分栏，右下角有「接下页」；不传就顺着排下去。
 */
export function ChapterCatalog({ label, caption, groups, pager, aside, empty, className = "" }: {
  label: string;
  caption?: ReactNode;
  groups: CatalogGroup[];
  /** 一条都没有时写在这里的话。 */
  empty?: ReactNode;
  pager?: CatalogPager;
  aside?: ReactNode;
  className?: string;
}) {
  // 空着的小节不留标题。
  const listed = groups.filter((group) => group.entries.length);
  const rows = listed.flatMap((group) => [
    group.heading || group.note ? <div key={`${group.key}:heading`} className="cc-h">
      {group.heading ? <div className="cap">{group.heading}</div> : null}
      {group.note ? <div className="pencil-note">{group.note}</div> : null}
    </div> : null,
    ...group.entries.map((entry) => {
      const page = entry.page ? bookPageById(entry.page) : undefined;
      const inner = <>
        <span className="l">
          <span className="nm">{entry.label}</span>
          <span className="ld" aria-hidden="true" />
          {page ? <span className="pn">{page.folio}</span> : null}
          {entry.meta ? <span className="mt">{entry.meta}</span> : null}
        </span>
        {entry.note ? <span className="ds">{entry.note}</span> : null}
      </>;
      const cls = `ti${entry.small ? " s" : ""}${entry.active ? " on" : ""}`;
      return entry.to
        ? <Link key={entry.key} className={cls} to={entry.to} data-entry data-to={entry.to} data-page={page?.id} title={entry.title} aria-current={entry.active ? "page" : undefined} onClick={entry.pick ? (event: React.MouseEvent) => { event.preventDefault(); entry.pick?.(); } : undefined}>{inner}</Link>
        : <button key={entry.key} type="button" className={cls} data-entry data-to={entry.to} data-page={page?.id} title={entry.title} aria-current={entry.active ? "page" : undefined} disabled={!entry.pick} onClick={entry.pick}>{inner}</button>;
    }),
  ]);
  return <div className={`cc${aside ? " has-aside" : ""}${className ? ` ${className}` : ""}`} data-catalog>
    {aside ? <div className="cc-aside">{aside}</div> : null}
    {pager
      ? <nav className="cc-list pgs" aria-label={label} ref={pager[0]}>
        <div className="cols cat" ref={pager[1]}>{caption ? <div className="cap">{caption}</div> : null}{listed.length ? rows : empty ? <div data-catalog-empty>{empty}</div> : null}</div>
        {listed.length ? <PagerMore pager={pager[2]} className="ccmore" /> : null}
      </nav>
      : <nav className="cc-list" aria-label={label}>{caption ? <div className="cap">{caption}</div> : null}{listed.length ? rows : empty ? <div data-catalog-empty>{empty}</div> : null}</nav>}
  </div>;
}
