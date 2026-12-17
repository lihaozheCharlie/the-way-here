import { useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import type { LifeMapView, RelationshipsView, StructuredCard, WikiPageSummary } from "@the-way-here/shared";
import { BookPage } from "../../shared/book/BookPage";
import { ChapterCatalog, type CatalogEntry, type CatalogGroup } from "../../shared/book/ChapterCatalog";
import { useColumnPager } from "../../shared/book/paging";
import { useBookTurn } from "../../shared/book/turn";
import { pageHref } from "../../shared/routing";
import { useApi } from "../../shared/use-api";
import { useDemoLabels, useI18n } from "../../shared/i18n";
import { PageAgentContext } from "../desktop/InspectorContext";
import { LEAF_RING, filterAndSortPeople, formatRelationshipDate, leafAngle, personRoleIds, primaryPersonRole, rolePersonCount, type RelationshipPerson } from "./relationships-model";

const TILTS = ["-5deg", "3deg", "-3deg", "4deg", "-2deg"];
const CENTER = { x: 190, y: 150 };

function GraphNode({ x, y, label, pressed, hint, onPick, children }: { x: number; y: number; label: string; pressed: boolean; hint: string; onPick: () => void; children: ReactNode }) {
  return <g className="gn" role="button" tabIndex={0} aria-pressed={pressed} aria-label={hint} transform={`translate(${x} ${y})`}
    onClick={onPick} onKeyDown={(event: KeyboardEvent<SVGGElement>) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.currentTarget.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    }}>{children}<title>{label}</title></g>;
}

/**
 * 人与世界是一页目录：左边是关系网络和住过的城市，右边按关系角色列着每一个人。
 * 点一个人直接翻到他的那一页；那一页上的「‹ 人与世界」翻回这里。
 */
export function BookPeople({ revision }: { revision: number }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const navigate = useNavigate();
  const turn = useBookTurn();
  const [roleId, setRoleId] = useState("all");
  const { data, loading, error } = useApi<RelationshipsView>("/api/views/relationships", revision);
  const { data: lifeMap } = useApi<LifeMapView>("/api/views/life-map", revision);
  const [root, cols, pager] = useColumnPager(roleId);

  const heading = (page: WikiPageSummary) => demo.heading(page.relativePath, page.excerpt) || demo.title(page.title);
  const roleLabel = (role: StructuredCard) => demo.heading(role.id, role.excerpt) || demo.title(role.title);
  const people: RelationshipPerson[] = data?.groups.flatMap((group) => group.people.map((person) => ({ person, group: group.name }))) ?? [];
  const roles = data?.roles ?? [];
  const title = t("人与世界");

  if (loading) return <BookPage page="people" title={title} sub={t("记下出现在你世界里的人。")}><div className="wr"><p className="book-note" role="status">{t("正在整理人物与关系…")}</p></div></BookPage>;
  if (error || !data) return <BookPage page="people" title={title} sub={t("记下出现在你世界里的人。")}><div className="wr"><p className="book-note" role="alert">{error ? t("这一页暂时读不出来，请刷新重试。") : t("暂时读不出人物。")}</p></div></BookPage>;

  const cities = new Map<string, WikiPageSummary>();
  for (const stage of lifeMap?.stages ?? []) for (const place of stage.relatedPlaces) {
    const name = heading(place).split(/[：:]/)[0]?.trim();
    if (name && !cities.has(name)) cities.set(name, place);
  }

  const slots = roles.slice(0, 6).map((role, index, all) => {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / Math.max(all.length, 1);
    return { role, angle, x: CENTER.x + Math.cos(angle) * 86, y: CENTER.y + Math.sin(angle) * 74 };
  });
  const slotOf = new Map(slots.map((slot) => [slot.role.id, slot]));
  const inRole = (role: StructuredCard) => people.filter(({ person }) => primaryPersonRole(person, roles)?.id === role.id);
  const placed = new Map<string, number>();
  const angles: number[] = [];
  const network = people
    .filter(({ person }) => slotOf.has(primaryPersonRole(person, roles)?.id ?? ""))
    .sort((a, b) => b.person.mentionCount - a.person.mentionCount).slice(0, 12)
    .map((item) => {
      const slot = slotOf.get(primaryPersonRole(item.person, roles)!.id)!;
      const index = placed.get(slot.role.id) ?? 0;
      placed.set(slot.role.id, index + 1);
      const angle = leafAngle(slot.angle + (index - (inRole(slot.role).length - 1) / 2) * 0.42, angles);
      angles.push(angle);
      return { ...item, x: CENTER.x + Math.cos(angle) * LEAF_RING.x, y: CENTER.y + Math.sin(angle) * LEAF_RING.y };
    });

  function go(to: string) { if (turn) turn("forward", () => navigate(to)); else navigate(to); }
  // 一个人点开就是他那一页；带着 from，那一页知道该翻回这里。
  const openPage = (id: string) => go(`${pageHref(id)}?from=people`);
  function pickRole(next: string) { setRoleId(next); }

  // 目录按各人的主要角色分组，顺序照角色清单；最近被提到的人排在前面。
  const ordered = filterAndSortPeople(people, roles, "all", "", "recent");
  const entryOf = ({ person }: RelationshipPerson): CatalogEntry => ({
    key: person.id, label: heading(person), to: `${pageHref(person.id)}?from=people`, pick: () => openPage(person.id),
    // 行首写最近一次被提到的时间；这个人还挂着别的角色时跟在后面，主要角色已经写在组标题上。
    meta: [formatRelationshipDate(person.lastMention), ...personRoleIds(person, roles).filter((id) => id !== primaryPersonRole(person, roles)?.id).map((id) => roleLabel(roles.find((role) => role.id === id)!))].filter(Boolean).join(" · "),
    note: demo.excerpt(person.relativePath, person.excerpt) || undefined,
  });
  const groups: CatalogGroup[] = [
    ...roles.filter((role) => roleId === "all" || role.id === roleId).map((role): CatalogGroup => ({
      key: role.id, heading: roleLabel(role), note: t("${count} 人", { count: rolePersonCount(people, role, roles) }), entries: ordered.filter((item) => primaryPersonRole(item.person, roles)?.id === role.id).map(entryOf),
    })),
    ...(roleId === "all" && ordered.some((item) => !primaryPersonRole(item.person, roles)) ? [{ key: "none", heading: t("未归类"), entries: ordered.filter((item) => !primaryPersonRole(item.person, roles)).map(entryOf) }] : []),
  ];
  const empty = people.length
    ? <p className="book-note">{t("这个角色下还没有人物。换一个角色看看。")}</p>
    : <div className="book-note">{t("具体人物还没有形成页面。记录里多出现几次某个人，这里会长出来。")}
        {roles.length ? <div className="pl">{roles.map((role) => <button key={role.id} type="button" className="chip" onClick={() => openPage(role.id)}>{t("角色　${role}", { role: roleLabel(role) })}</button>)}</div> : null}
      </div>;
  const aside = <>
    <div className="pencil-note">{t("关系网络")}</div>
    {people.length ? <svg className="net" viewBox="0 0 380 300" role="img" aria-label={t("人物关系网络")}>
      {slots.map((slot) => <line key={`self-${slot.role.id}`} className="spoke" x1={CENTER.x} y1={CENTER.y} x2={slot.x} y2={slot.y} />)}
      {network.map(({ person, x, y }) => { const slot = slotOf.get(primaryPersonRole(person, roles)!.id)!; return <line key={`leaf-${person.id}`} className="leaf-line" x1={slot.x} y1={slot.y} x2={x} y2={y} />; })}
      {slots.map((slot) => { const label = roleLabel(slot.role); const width = Math.max(74, label.length * 7 + 16); return <GraphNode key={slot.role.id} x={slot.x} y={slot.y} label={label} pressed={roleId === slot.role.id}
        hint={t("按关系角色筛选：${role}", { role: label })} onPick={() => pickRole(roleId === slot.role.id ? "all" : slot.role.id)}>
        <rect x={-width / 2} y={-11} width={width} height={22} rx="2" /><text y="4" textAnchor="middle">{label}</text>
      </GraphNode>; })}
      {network.map(({ person, x, y }) => <GraphNode key={person.id} x={x} y={y} label={heading(person)} pressed={false} hint={heading(person)} onPick={() => openPage(person.id)}>
        <circle r="13" /><text y="4" textAnchor="middle">{heading(person).slice(0, 1)}</text>
      </GraphNode>)}
      <g className="me"><circle cx={CENTER.x} cy={CENTER.y} r="22" /><text x={CENTER.x} y={CENTER.y + 5} textAnchor="middle">{t("我")}</text></g>
    </svg> : null}
    {cities.size ? <>
      <div className="pencil-note cities-note">{t("生活过的城市")}</div>
      <div className="cities">{[...cities].map(([name, place], index) => <button key={name} type="button" style={{ "--r": TILTS[index % TILTS.length] } as CSSProperties} title={heading(place)} onClick={() => go(pageHref(place.id))}>{name}</button>)}</div>
    </> : null}
  </>;
  return <>
    <BookPage page="people" title={title} sub={t("${people} 位人物，${cities} 座城市", { people: people.length, cities: cities.size })} pager={pager}>
      <div className="wr has-fold people-catalog">
        <div className="fold" role="group" aria-label={t("按关系角色筛选")}>
          <button type="button" className={roleId === "all" ? "on" : ""} aria-pressed={roleId === "all"} onClick={() => pickRole("all")}>{t("全部人物")}<small>{people.length || ""}</small></button>
          {roles.map((role) => <button key={role.id} type="button" className={roleId === role.id ? "on" : ""} aria-pressed={roleId === role.id} onClick={() => pickRole(role.id)}>{roleLabel(role)}<small>{rolePersonCount(people, role, roles) || ""}</small></button>)}
        </div>
        <ChapterCatalog label={title} pager={[root, cols, pager]} groups={groups} aside={aside} empty={empty} />
      </div>
    </BookPage>
    <PageAgentContext context={{ scope: title, title, summary: t("这里记着出现在你世界里的人。"), defaultMode: "write", suggestions: [t("这个人最近和我之间发生了什么？帮我回到原始记录看看。"), t("我觉得这个人的关系角色不太准，想和你一起核对。")] }} />
  </>;
}

