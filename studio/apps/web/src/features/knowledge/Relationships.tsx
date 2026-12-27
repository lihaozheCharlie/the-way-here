import { tr, useDemoLabels } from "../../shared/i18n";
import { GraphViewport } from "../../shared/GraphViewport";
import { FileListRow } from "../../shared/FileMenu";
import { SearchField } from "../../shared/form-controls";
import React, { useEffect, useRef, useState } from "react";
import { NavLink, useSearchParams } from "react-router-dom";
import type { RelationshipsView, WikiPage, WikiRun } from "@the-way-here/shared";
import { apiPageHref } from "../../shared/routing";
import { useApi } from "../../shared/use-api";
import { PageAgentContext } from "../desktop/InspectorContext";
import { openContextAgent } from "../collaboration/model";
import { pageTraces, personQuote, quoteRequest, type PageTrace } from "../collaboration/quote";
import { undoRevision } from "../collaboration/revision-actions";
import { PageLink } from "../../shared/routing";
import { Empty, Icon, Loading } from "../../shared/ui";
import { UnderstandingBanner } from "./UnderstandingLayout";
import { filterAndSortPeople, formatRelationshipDate, personRoleIds, primaryPersonRole, rolePersonCount, toggleRelationshipSelection, type RelationshipSort } from "./relationships-model";
import "../sources/photo-memory.css";
import { StructuredExplorer } from "./Cards";
import { EmbeddedPagePreview } from "./PagePreview";

function PersonAvatar({ person, label }: { person: { title: string; avatarUrl?: string }; label?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [person.avatarUrl]);
  const initial = (label || person.title).slice(0, 1);
  return person.avatarUrl && !failed ? <img src={person.avatarUrl} alt="" loading="lazy" onError={() => setFailed(true)} /> : <>{initial}</>;
}

function PersonGraphAvatar({ url, radius }: { url: string; radius: number }) {
  const id = React.useId().replace(/:/g, "");
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  return failed ? null : <><defs><clipPath id={id}><circle r={radius} /></clipPath></defs><image href={url} x={-radius} y={-radius} width={radius * 2} height={radius * 2} clipPath={`url(#${id})`} preserveAspectRatio="xMidYMid slice" onError={() => setFailed(true)} /></>;
}

export function Relationships({ revision }: { revision: number }) {
  const demo = useDemoLabels();
  const name = (value?: string, relativePath?: string, excerpt?: string) => {
    if (!value) return "";
    const heading = relativePath ? demo.heading(relativePath, excerpt) : undefined;
    if (heading) return heading;
    const titled = demo.title(value);
    return titled === value ? demo.folder(value) : titled;
  };
  const { data, loading, error } = useApi<RelationshipsView>("/api/views/relationships", revision);
  const [params, setParams] = useSearchParams();
  const [roleId, setRoleId] = useState("all");
  const [sort, setSort] = useState<RelationshipSort>("recent");
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(50);
  const [traceNotice, setTraceNotice] = useState("");
  const selectedCardRef = useRef<HTMLButtonElement | null>(null);
  const people = data?.groups.flatMap((item) => item.people.map((person) => ({ person, group: item.name }))) || [];
  const filtered = data ? filterAndSortPeople(people, data.roles, roleId, query, sort) : [];
  const selected = filtered.find(({ person }) => person.id === params.get("person"));
  const personPage = useApi<WikiPage>(selected ? apiPageHref(selected.person.id) : "", revision);
  const runs = useApi<WikiRun[]>("/api/runs", revision);
  useEffect(() => {
    if (selected) selectedCardRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [selected?.person.id]);
  if (loading) return <Loading label={tr("正在整理人物与关系")} />;
  if (error || !data) return <Empty>{error ? tr(error) : tr("暂无人物")}</Empty>;
  const relationshipRoles = data.roles;
  const selectedName = selected ? name(selected.person.title, selected.person.relativePath, selected.person.excerpt) : "";
  const selectedPrimaryRole = selected ? primaryPersonRole(selected.person, data.roles) : undefined;
  const selectedRoleName = selected ? (selectedPrimaryRole ? name(selectedPrimaryRole.title, selectedPrimaryRole.id, selectedPrimaryRole.excerpt) : name(selected.group)) : "";
  const personQuoteValue = selected && personPage.data
    ? personQuote({ pageId: selected.person.id, title: selectedName, crumb: `${tr("人与世界")} › ${selectedName}`, aliases: selected.person.aliases.map((alias) => name(alias)), role: selectedRoleName, excerpt: (selected.person.excerpt && demo.excerpt(selected.person.relativePath, selected.person.excerpt)) || "", markdown: personPage.data.markdown })
    : undefined;
  const personTraces = selected && personPage.data ? pageTraces(runs.data, selected.person.id, personPage.data.markdown, personQuoteValue?.segments) : [];
  async function undoPersonTrace(trace: PageTrace) {
    setTraceNotice("");
    try {
      const result = await undoRevision(trace.run);
      if (result.failed.length) setTraceNotice(tr("页面上的原文已经变了，这次修改没能撤回。"));
    } catch {
      setTraceNotice(tr("没能撤回这次修改，请稍后重试。"));
    }
  }
  function selectPerson(id?: string, replace = false) { setParams((current) => { const next = new URLSearchParams(current); if (id) next.set("person", id); else next.delete("person"); return next; }, { replace }); }
  function changeRole(nextRoleId: string) { setRoleId(nextRoleId); setVisibleCount(50); selectPerson(undefined, true); }
  function choosePerson(id: string) {
    const item = people.find(({ person }) => person.id === id);
    const primaryRole = item ? primaryPersonRole(item.person, relationshipRoles) : undefined;
    setRoleId(primaryRole?.id || "all");
    selectPerson(id);
  }
  function closePerson() {
    const trigger = selectedCardRef.current;
    selectPerson(undefined);
    requestAnimationFrame(() => trigger?.focus());
  }
  function togglePersonCard(id: string) {
    const nextId = toggleRelationshipSelection(selected?.person.id, id);
    if (!nextId) {
      closePerson();
      return;
    }
    choosePerson(nextId);
  }
  if (!people.length && data.roles.length) return <div className="understanding-people-page"><UnderstandingBanner tone="people" title={tr("人与世界")} description={tr("具体人物还没有形成页面，可以先从已经整理出的关系角色继续阅读。")} count={data.roles.length} countLabel={tr("个关系角色")} /><StructuredExplorer cards={data.roles} revision={revision} contextScope={tr("人与世界 · 关系角色")} /></div>;
  const networkRoles = data.roles.slice(0, 6);
  const networkRoleIds = new Set(networkRoles.map((role) => role.id));
  const networkPeople = people.filter(({ person }) => { const role = primaryPersonRole(person, data.roles); return role && networkRoleIds.has(role.id); }).sort((a, b) => b.person.mentionCount - a.person.mentionCount).slice(0, 12);
  const rolePositions = networkRoles.map((role, index) => ({ role, tone: index % 4 + 1, x: 190 + Math.cos((Math.PI * 2 * index) / Math.max(networkRoles.length, 1) - Math.PI / 2) * 104, y: 190 + Math.sin((Math.PI * 2 * index) / Math.max(networkRoles.length, 1) - Math.PI / 2) * 104 }));
  const personPositions = networkPeople.map((item, index) => {
    const primaryRole = primaryPersonRole(item.person, data.roles);
    return { ...item, primaryRole, tone: Math.max(0, data.roles.findIndex((role) => role.id === primaryRole?.id)) % 4 + 1, x: 190 + Math.cos((Math.PI * 2 * index) / Math.max(networkPeople.length, 1) - Math.PI / 2) * 164, y: 190 + Math.sin((Math.PI * 2 * index) / Math.max(networkPeople.length, 1) - Math.PI / 2) * 164 };
  });
  const activeRole = data.roles.find((role) => role.id === roleId);
  const selectedRole = selected ? primaryPersonRole(selected.person, data.roles) : activeRole;
  const selectedIndex = selected ? filtered.findIndex(({ person }) => person.id === selected.person.id) : -1;
  const renderCount = Math.max(visibleCount, selectedIndex + 1);
  return <div className="understanding-people-page">
    <header className="relationships-page-head"><div><h1>{tr("人与世界")}</h1><p>{tr("这里记录了出现在你世界里的人。模型已根据已有记录为他们分类，你可以随时调整。")}</p></div><div className="relationships-head-stat"><b>{data.totalPeople + data.roles.length}</b><span>{tr("个人与关系角色")}</span></div></header>
    <div className="relationships-workspace">
      <div className="relationships-graph-col">
        <section className="relationships-graph-card" aria-labelledby="relationship-web-title">
          <header><h2 id="relationship-web-title">{tr("关系网络")}</h2><span>{networkPeople.length} {tr("个高关联人物")}</span></header>
          <p>{tr("线条来自人物页已记录的关系角色；点击任意节点，右侧列表会自动高亮并展开对应的人。")}</p>
          <GraphViewport label={tr("人物与关系角色网络")} width={380} height={380}>
            <g className="relationships-edges">{rolePositions.map(({ role, x, y, tone }) => <line key={`self-${role.id}`} className={`tone-${tone}${roleId === role.id ? " is-active" : ""}`} x1="190" y1="190" x2={x} y2={y} />)}{personPositions.map(({ person, primaryRole, x, y, tone }) => { const linkedRole = rolePositions.find(({ role }) => role.id === primaryRole?.id)!; return <line key={`person-${person.id}`} className={`tone-${tone}${selected?.person.id === person.id ? " is-active" : ""}`} x1={linkedRole.x} y1={linkedRole.y} x2={x} y2={y} />; })}</g>
            <g className="relationships-center" role="button" tabIndex={0} aria-label={tr("显示全部关系")} onClick={() => changeRole("all")} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); changeRole("all"); } }}><circle cx="190" cy="190" r="26" /><text x="190" y="194">{tr("我")}</text></g>
            {rolePositions.map(({ role, x, y, tone }) => <g className={`relationships-role-node tone-${tone}${roleId === role.id ? " is-selected" : ""}`} role="button" tabIndex={0} aria-label={tr("筛选关系角色：${role.title}", { "role.title": name(role.title, role.id, role.excerpt) })} aria-pressed={roleId === role.id} key={role.id} transform={`translate(${x} ${y})`} onClick={() => changeRole(role.id)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); changeRole(role.id); } }}><circle r="22" /><text y="4">{name(role.title, role.id, role.excerpt).slice(0, 6)}</text></g>)}
            {personPositions.map(({ person, x, y, tone, primaryRole }) => { const dimmed = roleId !== "all" && !personRoleIds(person, data.roles).includes(roleId); const isSelected = selected?.person.id === person.id; const radius = person.avatarUrl ? 18 : Math.min(11, 5.5 + person.mentionCount / 8); return <g className={`relationships-person-node tone-${tone}${isSelected ? " is-selected" : ""}${dimmed ? " is-dim" : ""}`} role="button" tabIndex={0} aria-label={tr("查看 ${person.title}${p1}", { "person.title": name(person.title, person.relativePath, person.excerpt), "p1": primaryRole ? tr("，${title}", { title: name(primaryRole.title, primaryRole.id, primaryRole.excerpt) }) : "" })} aria-expanded={isSelected} key={person.id} transform={`translate(${x} ${y})`} onClick={() => choosePerson(person.id)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); choosePerson(person.id); } }}><circle r={radius} />{person.avatarUrl ? <PersonGraphAvatar url={person.avatarUrl} radius={radius} /> : null}<text y={radius + 12}>{name(person.title, person.relativePath, person.excerpt).slice(0, 7)}</text></g>; })}
          </GraphViewport>
        </section>
      </div>
      <section className="relationships-list-col" aria-label={tr("人物列表")}>
        <div className="relationships-toolbar"><SearchField name="people-search" autoComplete="off" aria-label={tr("搜索人物")} value={query} onChange={(event) => { setQuery(event.target.value); setVisibleCount(50); selectPerson(undefined, true); }} placeholder={tr("搜索姓名、别名或人物线索…")} trailing={<span aria-live="polite">{filtered.length} {tr("人")}</span>} /><div role="group" aria-label={tr("人物排序")}>{[["recent", tr("最近影响")], ["connected", tr("关联最多")], ["name", tr("按姓名")]].map(([value, label]) => <button type="button" key={value} className={sort === value ? "active" : ""} aria-pressed={sort === value} onClick={() => { setSort(value as RelationshipSort); setVisibleCount(50); selectPerson(undefined, true); }}>{label}</button>)}</div></div>
        <div className="relationships-role-filters" aria-label={tr("按关系角色筛选")}><button type="button" className={roleId === "all" ? "active tone-0" : "tone-0"} aria-pressed={roleId === "all"} onClick={() => changeRole("all")}><i />{tr("全部") + " "}<span>{data.totalPeople}</span></button>{data.roles.map((role, index) => <button type="button" className={`tone-${index % 4 + 1}${roleId === role.id ? " active" : ""}`} aria-pressed={roleId === role.id} key={role.id} onClick={() => changeRole(role.id)}><i />{name(role.title, role.id, role.excerpt)} <span>{rolePersonCount(people, role, data.roles)}</span></button>)}</div>
        {filtered.length ? <div className="relationships-people-grid">{filtered.slice(0, renderCount).map(({ person, group: groupName }, index) => { const primaryRole = primaryPersonRole(person, data.roles); const tone = primaryRole ? Math.max(0, data.roles.findIndex((role) => role.id === primaryRole.id)) % 4 + 1 : 0; const isSelected = selected?.person.id === person.id; return <React.Fragment key={person.id}><FileListRow page={person} onRenamed={page => selectPerson(page.id, true)} onDeleted={() => selectPerson(undefined, true)}><button ref={isSelected ? selectedCardRef : undefined} type="button" className={`relationships-person-card tone-${tone}${isSelected ? " is-selected" : ""}`} aria-expanded={isSelected} onClick={() => togglePersonCard(person.id)}><span className="relationships-avatar"><PersonAvatar person={person} label={name(person.title, person.relativePath, person.excerpt)} /></span><span className="relationships-person-body"><span className="relationships-person-title"><b>{name(person.title, person.relativePath, person.excerpt)}</b><time dateTime={person.lastMention}>{formatRelationshipDate(person.lastMention)}</time></span><span className="relationships-role-chip"><i />{(primaryRole ? name(primaryRole.title, primaryRole.id, primaryRole.excerpt) : name(groupName))} · {person.mentionCount} {tr("处关联")}</span><span className="relationships-person-excerpt">{(person.excerpt && demo.excerpt(person.relativePath, person.excerpt)) || tr("这个人物页还没有可以展示的摘要。")}</span></span></button></FileListRow>{isSelected ? <article className={`relationships-person-detail tone-${tone}${index % 2 ? " detail-from-right" : ""}`} aria-live="polite">{selected?.person.id === person.id && personQuoteValue ? <button type="button" className="relationships-ask" onClick={() => openContextAgent(quoteRequest(personQuoteValue, { intent: "chat" }))}><Icon name="spark" size={14} />{tr("聊聊 TA")}</button> : null}<button type="button" className="relationships-detail-close" aria-label={tr("收起 ${person.title}", { "person.title": name(person.title, person.relativePath, person.excerpt) })} onClick={closePerson}><Icon name="close" size={14} /></button><header><span className="relationships-avatar"><PersonAvatar person={person} label={name(person.title, person.relativePath, person.excerpt)} /></span><div><h2>{name(person.title, person.relativePath, person.excerpt)}</h2><p>{person.aliases.length ? tr("别名 · ${p0}", { "p0": person.aliases.map((alias) => name(alias)).join(" · ") }) : tr("暂无别名记录")}</p></div></header><div className="relationships-detail-links">{person.relatedStages.map((page) => <PageLink key={page.id} page={page}>{tr("阶段 ·") + " "}{name(page.title, page.relativePath, page.excerpt)}</PageLink>)}{person.relatedRoles.map((page) => <PageLink key={page.id} page={page}>{tr("角色 ·") + " "}{name(page.title, page.relativePath, page.excerpt)}</PageLink>)}{person.relatedSystems.map((page) => <PageLink key={page.id} page={page}>{tr("系统 ·") + " "}{name(page.title, page.relativePath, page.excerpt)}</PageLink>)}</div>{person.photos?.length ? <section aria-label={tr("人物影像")}><h3>{tr("影像")}</h3><div className="relationships-photo-gallery">{person.photos.map((photo) => <NavLink key={photo.imageUrl} to={`/sources?file=${encodeURIComponent(photo.reportPageId)}`}><img src={photo.imageUrl} alt={name(photo.title)} loading="lazy" /><span>{name(photo.title)} {tr("· 回到照片与讲述")}</span></NavLink>)}</div></section> : null}{selected?.person.id === person.id && personTraces.length ? <div className="relationships-fix-traces" role="status">{personTraces.map((trace) => trace.type === "rev" ? <div key={`${trace.runId}:${trace.excerpt}`} className="relationships-fix-trace is-rev"><span>{tr("已按你的说法修正")}</span><button type="button" onClick={() => void undoPersonTrace(trace)}>{tr("撤销")}</button></div> : <div key={`${trace.runId}:${trace.excerpt}`} className="relationships-fix-trace is-doubt"><span>{tr("你存疑")}：{trace.excerpt}</span><button type="button" onClick={() => personQuoteValue && openContextAgent(quoteRequest(personQuoteValue, { intent: "fix", focusKey: trace.key }))}>{tr("去说明")}</button><button type="button" onClick={() => void undoPersonTrace(trace)}>{tr("清除")}</button></div>)}{traceNotice ? <p role="status">{traceNotice}</p> : null}</div> : null}<EmbeddedPagePreview key={person.id} page={person} revision={revision} onRenamed={(renamed) => selectPerson(renamed.id, true)} /></article> : null}</React.Fragment>; })}{renderCount < filtered.length ? <button type="button" className="relationships-load-more" onClick={() => setVisibleCount((value) => Math.max(value, renderCount) + 50)}>{tr("继续显示") + " "}{Math.min(50, filtered.length - renderCount)} {tr("人")}</button> : null}</div> : <Empty>{tr("没有匹配的人物。可以换一个关键词，或清除当前角色筛选。")}</Empty>}
      </section>
    </div>
    <PageAgentContext context={{ scope: tr("人与世界 · ${p0}", { "p0": selectedRole ? name(selectedRole.title, selectedRole.id, selectedRole.excerpt) : tr("全部人物") }), title: selected ? name(selected.person.title, selected.person.relativePath, selected.person.excerpt) : tr("补充一个重要人物"), pageId: selected?.person.id, summary: selected?.person.excerpt ? demo.excerpt(selected.person.relativePath, selected.person.excerpt) : tr("当前还没有选中的人物。"), defaultMode: "write", focus: personQuoteValue, suggestions: [selected ? tr("我想补充一段与${selected.person.title}有关的经历，请更新人物页和受影响的关系结构。", { "selected.person.title": name(selected.person.title, selected.person.relativePath, selected.person.excerpt) }) : tr("我想起了一个重要人物还没有记录，请帮我创建人物页并连接到合适的关系角色。"), tr("请检查当前人物记录是否遗漏了别名、关系功能或关键经历。")] }} />
  </div>;
}
