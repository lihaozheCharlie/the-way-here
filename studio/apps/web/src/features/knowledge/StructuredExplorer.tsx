import { tr, useDemoLabels } from "../../shared/i18n";
import { FileMenu } from "../../shared/FileMenu";
import { SearchField } from "../../shared/form-controls";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { StructuredCard } from "@the-way-here/shared";
import { PageAgentContext } from "../desktop/InspectorContext";
import { Empty, Icon } from "../../shared/ui";
import { FileBrowserWorkspace, FileBrowserPane, FileBrowserItem } from "../../shared/FileBrowser";
import { DocumentPreview } from "../../shared/DocumentPreview";

/** 旧版卡片工作台：只剩人与世界在「人物还没成形、只有关系角色」时使用。 */
export function StructuredExplorer({ cards, revision, contextScope, emptyLabel = tr("暂无内容"), suggestions = [] }: { cards: StructuredCard[]; revision: number; contextScope: string; emptyLabel?: string; suggestions?: string[] }) {
  const demo = useDemoLabels();
  const shownCard = (card: StructuredCard) => ({ title: demo.heading(card.id, card.excerpt) || demo.title(card.title), excerpt: demo.excerpt(card.id, card.excerpt) });
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [indexOpen, setIndexOpen] = useState(true);
  const filtered = useMemo(() => cards.filter((card) => `${card.title} ${card.excerpt} ${card.sections.map((section) => `${section.heading} ${section.body}`).join(" ")}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())), [cards, query]);
  const selected = filtered.find((card) => card.id === params.get("item")) || filtered[0];
  const selectedIndex = selected ? filtered.findIndex((card) => card.id === selected.id) : -1;
  if (!cards.length) return <Empty>{emptyLabel}</Empty>;
  function selectItem(id: string) { setParams((current) => { const next = new URLSearchParams(current); next.set("item", id); return next; }); }
  function moveSelection(delta: number) {
    const next = filtered[selectedIndex + delta];
    if (next) selectItem(next.id);
  }
  return <>
    <FileBrowserWorkspace label={contextScope} filesOpen={indexOpen}>
      <FileBrowserPane label={tr("内容列表")} count={`${filtered.length} / ${cards.length}`} open={indexOpen} onToggle={() => setIndexOpen(value => !value)}
        toolbar={<SearchField name="collection-search" autoComplete="off" aria-label={tr("在当前分类中查找")} value={query} onChange={event => setQuery(event.target.value)} placeholder={tr("在当前分类中查找…")} />}>
        {filtered.map(card => <FileBrowserItem key={card.id} page={{ ...card, relativePath: card.id }} active={selected?.id === card.id} onSelect={() => selectItem(card.id)}
          actions={<FileMenu page={card} onRenamed={page => selectItem(page.id)} />} />)}
      </FileBrowserPane>
      {selected ? <DocumentPreview pageId={selected.id} revision={revision} onRenamed={renamed => selectItem(renamed.id)}
        footer={<div className="collection-pager"><button disabled={selectedIndex <= 0} onClick={() => moveSelection(-1)}><Icon name="back" size={15} />{tr("上一条")}</button><span>{selectedIndex + 1} / {filtered.length}</span><button disabled={selectedIndex >= filtered.length - 1} onClick={() => moveSelection(1)}>{tr("下一条")}<Icon name="arrow" size={15} /></button></div>} />
        : <div className="source-preview-empty"><Empty>{tr("没有匹配内容")}</Empty></div>}
    </FileBrowserWorkspace>
    {selected && <PageAgentContext context={{ scope: contextScope, title: shownCard(selected).title, pageId: selected.id, summary: shownCard(selected).excerpt, defaultMode: "write", suggestions: suggestions.length ? suggestions : [tr("我想补充一段新经历，请帮我放到当前内容的合适位置。"), tr("请沿着当前页面的证据，告诉我还有什么值得继续追问。")] }} />}
  </>;
}
