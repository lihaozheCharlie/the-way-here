import { useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { LifeMapView, RelationshipsView, StructuredCard, WikiPageSummary } from "@the-way-here/shared";
import { BookPage } from "../../shared/book/BookPage";
import { useBookTurn } from "../../shared/book/turn";
import { pageHref } from "../../shared/routing";
import { useApi } from "../../shared/use-api";
import { useDemoLabels, useI18n } from "../../shared/i18n";
import { PageAgentContext } from "../desktop/InspectorContext";
import { LEAF_RING, filterAndSortPeople, formatRelationshipDate, leafAngle, personRoleIds, primaryPersonRole, rolePersonCount, type RelationshipPerson, type RelationshipSort } from "./relationships-model";
import { BookPageReader } from "./BookPageReader";

const TILTS = ["-5deg", "3deg", "-3deg", "4deg", "-2deg"];
const CENTER = { x: 190, y: 150 };

/** 关系网络上的一个点：鼠标和键盘都能点。 */
function GraphNode({ x, y, label, pressed, hint, onPick, children }: { x: number; y: number; label: string; pressed: boolean; hint: string; onPick: () => void; children: ReactNode }) {
  return <g className="gn" role="button" tabIndex={0} aria-pressed={pressed} aria-label={hint} transform={`translate(${x} ${y})`}
    onClick={onPick} onKeyDown={(event: KeyboardEvent<SVGGElement>) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.currentTarget.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    }}>{children}<title>{label}</title></g>;
}

/** 已有理解 · 人与世界：左边是关系网络和住过的城市，右边是人物，点开一个就在行内展开。点阵纸。 */
export function BookPeople({ revision }: { revision: number }) {
  const { t } = useI18n();
  const demo = useDemoLabels();
  const navigate = useNavigate();
  const turn = useBookTurn();
  const [params, setParams] = useSearchParams();
  const [roleId, setRoleId] = useState("all");
  const [sort, setSort] = useState<RelationshipSort>("recent");
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(6);
  const [reading, setReading] = useState("");
  const { data, loading, error } = useApi<RelationshipsView>("/api/views/relationships", revision);
  const { data: lifeMap } = useApi<LifeMapView>("/api/views/life-map", revision);

  const heading = (page: WikiPageSummary) => demo.heading(page.relativePath, page.excerpt) || demo.title(page.title);
  const roleLabel = (role: StructuredCard) => demo.heading(role.id, role.excerpt) || demo.title(role.title);
  const people: RelationshipPerson[] = data?.groups.flatMap((group) => group.people.map((person) => ({ person, group: group.name }))) ?? [];
  const roles = data?.roles ?? [];
  const openId = params.get("person") || "";
  const filtered = filterAndSortPeople(people, roles, roleId, query, sort);

  if (loading) {
    return <BookPage page="people" title={t("人与世界")} sub={t("记下出现在你世界里的人。")}><div className="wr"><p className="book-note" role="status">{t("正在整理人物与关系…")}</p></div></BookPage>;
  }
  if (error || !data) {
    return <BookPage page="people" title={t("人与世界")} sub={t("记下出现在你世界里的人。")}><div className="wr"><p className="book-note" role="alert">{error ? t(error) : t("暂时读不出人物。")}</p></div></BookPage>;
  }

  // 城市章：各阶段里出现过的地点，取名字（冒号前面的那一段）。
  const cities = new Map<string, WikiPageSummary>();
  for (const stage of lifeMap?.stages ?? []) for (const place of stage.relatedPlaces) {
    const name = heading(place).split(/[：:]/)[0]?.trim();
    if (name && !cities.has(name)) cities.set(name, place);
  }

  // 网络只画前几个角色和被提到最多的人：角色围着「我」，人围着各自的主要角色。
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
  const selected = filtered.find(({ person }) => person.id === openId);

  function goTo(to: string) {
    if (turn) turn("forward", () => navigate(to)); else navigate(to);
  }
  function pickRole(next: string) {
    setRoleId(next); setVisibleCount(6);
    setParams({}, { replace: true });
  }
  function togglePerson(id: string) {
    // 从图上点进来的人，列表先换到它的角色，保证能在列表里看到它。
    const item = people.find(({ person }) => person.id === id);
    const primary = item ? primaryPersonRole(item.person, roles) : undefined;
    if (id !== openId && primary && roleId !== "all" && primary.id !== roleId) setRoleId(primary.id);
    setParams(id === openId ? {} : { person: id }, { replace: id === openId });
  }

  const shown = filtered.slice(0, Math.max(visibleCount, filtered.findIndex(({ person }) => person.id === openId) + 1));
  const primaryOfSelected = selected ? primaryPersonRole(selected.person, roles) : undefined;

  return <>
    <BookPage page="people" title={t("人与世界")} sub={t("${people} 位人物，${cities} 座城市", { people: people.length, cities: cities.size })}>
      <div className="wr people-page">
        <div className="pcl">
          <div className="pencil-note">{t("关系网络")}</div>
          {people.length ? <svg className="net" viewBox="0 0 380 300" role="img" aria-label={t("人物关系网络")}>
            {slots.map((slot) => <line key={`self-${slot.role.id}`} className="spoke" x1={CENTER.x} y1={CENTER.y} x2={slot.x} y2={slot.y} />)}
            {network.map(({ person, x, y }) => { const slot = slotOf.get(primaryPersonRole(person, roles)!.id)!; return <line key={`leaf-${person.id}`} className="leaf-line" x1={slot.x} y1={slot.y} x2={x} y2={y} />; })}
            {slots.map((slot) => { const label = roleLabel(slot.role); const width = Math.max(74, label.length * 7 + 16); return <GraphNode key={slot.role.id} x={slot.x} y={slot.y} label={label} pressed={roleId === slot.role.id}
              hint={t("按关系角色筛选：${role}", { role: label })} onPick={() => pickRole(roleId === slot.role.id ? "all" : slot.role.id)}>
              <rect x={-width / 2} y={-11} width={width} height={22} rx="2" /><text y="4" textAnchor="middle">{label}</text>
            </GraphNode>; })}
            {network.map(({ person, x, y }) => <GraphNode key={person.id} x={x} y={y} label={heading(person)} pressed={person.id === openId} hint={heading(person)} onPick={() => togglePerson(person.id)}>
              <circle r="13" /><text y="4" textAnchor="middle">{heading(person).slice(0, 1)}</text>
            </GraphNode>)}
            <g className="me"><circle cx={CENTER.x} cy={CENTER.y} r="22" /><text x={CENTER.x} y={CENTER.y + 5} textAnchor="middle">{t("我")}</text></g>
          </svg> : <p className="book-note">{t("人物还没有连成网络。多记几篇提到他们的生活，这里会画出来。")}</p>}
          {cities.size ? <>
            <div className="pencil-note cities-note">{t("生活过的城市")}</div>
            <div className="cities">
              {[...cities].map(([name, place], index) => <button key={name} type="button" style={{ "--r": TILTS[index % TILTS.length] } as CSSProperties} title={heading(place)} onClick={() => setReading(place.id)}>{name}</button>)}
            </div>
          </> : null}
        </div>
        <div className="pcr">
          <div className="pbar">
            <label className="sx"><input aria-label={t("搜索姓名、别名或人物线索")} placeholder={t("搜索姓名、别名或人物线索")} value={query} onChange={(event) => { setQuery(event.target.value); setVisibleCount(6); setParams({}, { replace: true }); }} /></label>
            <select aria-label={t("排序")} value={sort} onChange={(event) => { setSort(event.target.value as RelationshipSort); setVisibleCount(6); }}>
              <option value="recent">{t("最近影响")}</option><option value="connected">{t("关联最多")}</option><option value="name">{t("按姓名")}</option>
            </select>
          </div>
          <div className="flt" role="group" aria-label={t("按关系角色筛选")}>
            <button type="button" className={`chip${roleId === "all" ? " on" : ""}`} aria-pressed={roleId === "all"} onClick={() => pickRole("all")}>{t("全部人物")}{people.length ? ` ${people.length}` : ""}</button>
            {roles.map((role) => <button key={role.id} type="button" className={`chip${roleId === role.id ? " on" : ""}`} aria-pressed={roleId === role.id} onClick={() => pickRole(role.id)}>{roleLabel(role)} {rolePersonCount(people, role, roles)}</button>)}
          </div>
          <div className="pl2 scroll">
            {!people.length ? <div className="pencil-note people-empty">{t("具体人物还没有形成页面。记录里多出现几次某个人，这里会长出来。")}</div> : null}
            {!people.length && roles.length ? <div className="pl">{roles.map((role) => <button key={role.id} type="button" className="chip" onClick={() => setReading(role.id)}>{t("角色　${role}", { role: roleLabel(role) })}</button>)}</div> : null}
            {people.length && !shown.length ? <div className="pencil-note people-empty">{t("没有匹配的人物。可以换一个关键词，或清除当前角色筛选。")}</div> : null}
            {shown.map(({ person, group }) => {
              const name = heading(person);
              const roleIds = personRoleIds(person, roles);
              const primary = primaryPersonRole(person, roles);
              const links = person.relatedStages.length + person.relatedSystems.length + roleIds.length;
              const open = person.id === openId;
              return <div key={person.id} className="person">
                <button type="button" className={`pr${open ? " on" : ""}`} aria-expanded={open} onClick={() => togglePerson(person.id)}>
                  <span className="av big" aria-hidden="true">{person.avatarUrl ? <img src={person.avatarUrl} alt="" loading="lazy" /> : name.slice(0, 1)}</span>
                  <span className="px"><b>{name}</b><time>{formatRelationshipDate(person.lastMention)}</time><em>{(primary ? roleLabel(primary) : group) || t("未归类")} · {t("${count} 处关联", { count: links })}</em><small>{demo.excerpt(person.relativePath, person.excerpt)}</small></span>
                </button>
                {open ? <div className="pd">
                  <div className="pencil-note">{person.aliases.length ? t("别名　${aliases}", { aliases: person.aliases.map((alias) => demo.title(alias)).join("　·　") }) : t("暂无别名记录")}</div>
                  <div className="pl">
                    {person.relatedStages.map((stage) => <button key={stage.id} type="button" className="chip" onClick={() => goTo(`/timeline?stage=${encodeURIComponent(stage.id)}`)}>{t("阶段　${stage}", { stage: heading(stage) })}</button>)}
                    {roles.filter((role) => roleIds.includes(role.id)).map((role) => <button key={role.id} type="button" className="chip" onClick={() => pickRole(role.id)}>{t("角色　${role}", { role: roleLabel(role) })}</button>)}
                    {person.relatedSystems.map((system) => <button key={system.id} type="button" className="chip" onClick={() => goTo(`/insights?${new URLSearchParams({ it: "sys", item: system.id })}`)}>{t("系统　${system}", { system: heading(system) })}</button>)}
                  </div>
                  {person.photos?.length ? <div className="phl-list">{person.photos.map((photo) => <button key={photo.imageUrl} type="button" className="phl" onClick={() => goTo(`/sources?file=${encodeURIComponent(photo.reportPageId)}`)}>
                    <img src={photo.imageUrl} alt="" loading="lazy" /><span>{demo.title(photo.title)}{t("　·　回到照片与讲述")}</span>
                  </button>)}</div> : null}
                  <p>{demo.excerpt(person.relativePath, person.excerpt)}</p>
                  <button type="button" className="lk sm" onClick={() => goTo(pageHref(person.id))}>{t("打开人物页")} ›</button>
                </div> : null}
              </div>;
            })}
            {filtered.length > shown.length ? <button type="button" className="lk sm more-people" onClick={() => setVisibleCount((value) => value + 50)}>{t("继续显示 ${count} 人", { count: Math.min(50, filtered.length - shown.length) })}</button> : null}
          </div>
        </div>
      </div>
    </BookPage>
    {reading ? <BookPageReader pageId={reading} revision={revision} note={t("从人与世界里点开的原文")} onClose={() => setReading("")} /> : null}
    <PageAgentContext context={{
      scope: t("人与世界 · ${role}", { role: primaryOfSelected ? roleLabel(primaryOfSelected) : t("全部人物") }),
      title: selected ? heading(selected.person) : t("人与世界"),
      pageId: selected?.person.id,
      summary: selected ? demo.excerpt(selected.person.relativePath, selected.person.excerpt) : t("这里记着出现在你世界里的人。"),
      defaultMode: "write",
      suggestions: [t("这个人最近和我之间发生了什么？帮我回到原始记录看看。"), t("我觉得这个人的关系角色不太准，想和你一起核对。")],
    }} />
  </>;
}
