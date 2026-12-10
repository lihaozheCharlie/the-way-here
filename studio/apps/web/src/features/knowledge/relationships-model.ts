import { tr, uiDateLocale } from "../../shared/i18n";
import type { PersonInsight, StructuredCard } from "@the-way-here/shared";

export type RelationshipPerson = { person: PersonInsight; group: string };
export type RelationshipSort = "recent" | "connected" | "name";

export function toggleRelationshipSelection(currentId: string | undefined, clickedId: string) {
  return currentId === clickedId ? undefined : clickedId;
}

export function personRoleIds(person: PersonInsight, roles: StructuredCard[]) {
  return roles.filter((role) => person.relatedRoles.some((related) => related.id === role.id || related.title === role.title)).map((role) => role.id);
}

export function primaryPersonRole(person: PersonInsight, roles: StructuredCard[]) {
  const ids = new Set(personRoleIds(person, roles));
  return roles.find((role) => ids.has(role.id));
}

export function rolePersonCount(people: RelationshipPerson[], role: StructuredCard, roles: StructuredCard[]) {
  return people.filter(({ person }) => personRoleIds(person, roles).includes(role.id)).length;
}

export function filterAndSortPeople(people: RelationshipPerson[], roles: StructuredCard[], roleId: string, query: string, sort: RelationshipSort) {
  const needle = query.trim().toLocaleLowerCase();
  return people
    .filter(({ person }) => (roleId === "all" || personRoleIds(person, roles).includes(roleId)) && `${person.title} ${person.aliases.join(" ")} ${person.excerpt}`.toLocaleLowerCase().includes(needle))
    .sort((a, b) => sort === "name"
      ? a.person.title.localeCompare(b.person.title, "zh-CN")
      : sort === "connected"
        ? b.person.mentionCount - a.person.mentionCount || a.person.title.localeCompare(b.person.title, "zh-CN")
        : (b.person.lastMention || "").localeCompare(a.person.lastMention || "") || b.person.mentionCount - a.person.mentionCount || a.person.title.localeCompare(b.person.title, "zh-CN"));
}

export function formatRelationshipDate(value?: string, now = new Date()) {
  if (!value) return tr("日期待补");
  const parsed = new Date(value);
  if (Number.isNaN(parsed.valueOf())) return value.slice(0, 10);
  const days = Math.max(0, Math.floor((now.valueOf() - parsed.valueOf()) / 86_400_000));
  if (days === 0) return tr("今天");
  if (days === 1) return tr("昨天");
  if (days < 30) return tr("${days} 天前", { "days": days });
  if (days < 365) return tr("${p0} 个月前", { "p0": Math.floor(days / 30) });
  return parsed.toLocaleDateString(uiDateLocale(), { year: "numeric", month: "short", day: "numeric" });
}

/** 关系网络上，人围着角色的那圈线：横向和纵向的半径，以及纸上两个点之间至少留的空隙。 */
export const LEAF_RING = { x: 152, y: 128 };
export const LEAF_GAP = 34;

/** 一个人摆在这圈线上的角度：和先摆下的人撞上了，就左右各让一试，保证每个点都露在外面。 */
export function leafAngle(base: number, taken: number[]): number {
  const clear = (angle: number) => taken.every((other) => Math.hypot((Math.cos(angle) - Math.cos(other)) * LEAF_RING.x, (Math.sin(angle) - Math.sin(other)) * LEAF_RING.y) >= LEAF_GAP);
  if (clear(base)) return base;
  for (let step = 1; step < 40; step += 1) {
    const aside = base + (step % 2 ? 1 : -1) * Math.ceil(step / 2) * 0.06;
    if (clear(aside)) return aside;
  }
  return base;
}
