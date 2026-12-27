import type { WikiPage, WikiRun } from "@the-way-here/shared";
import { api } from "../../api";
import { apiPageHref } from "../../shared/routing";
import { tr } from "../../shared/i18n";
import { locateInMarkdown, revisionEditsOf, splitFrontmatter } from "./revision";

type SavePageResult = { ok: boolean; modifiedAt?: string };

async function decideRevision(runId: string, decision: "adopted" | "kept" | "undone"): Promise<WikiRun> {
  return api<WikiRun>(`/api/runs/${encodeURIComponent(runId)}/revision`, { method: "POST", body: JSON.stringify({ decision }) });
}

function pageTarget(run: WikiRun): NonNullable<WikiRun["outputTarget"]> & { kind: "page-revision" } {
  if (run.outputTarget?.kind !== "page-revision") throw new Error(tr("这段对话没有改写提议"));
  return run.outputTarget;
}

/** 回信的改写带着它所基于的版本，落在版本记录里而不是页面上。 */
const rewritesPage = (run: WikiRun): boolean => run.outputTarget?.kind === "page-revision" && run.outputTarget.baseVersionId === undefined;

/** 一条提议改到哪一页：通常是绑定的那一页；主线的做法取自它牵着的线索时，改的是线索那一页。 */
function pageForEdit(run: WikiRun, original: string): string {
  const target = pageTarget(run);
  for (const segment of run.contextQuote?.segments ?? []) {
    if (!segment.pageId || segment.pageId === target.pageId) continue;
    if (locateInMarkdown(segment.text, original) || locateInMarkdown(original, segment.text)) return segment.pageId;
  }
  return target.pageId;
}

/** 把这一轮的提议写回它所在的页面：走和手动编辑同一个保存接口，带着读到的修改时间，页面在别处被改过就不会覆盖。 */
async function rewritePage(run: WikiRun, reverse: boolean): Promise<number[]> {
  const edits = revisionEditsOf(run);
  if (!edits) throw new Error(tr("这轮回答里没有找到改写提议"));
  const groups = new Map<string, Array<{ index: number; edit: (typeof edits)[number] }>>();
  edits.forEach((edit, index) => {
    const pageId = pageForEdit(run, edit.original);
    groups.set(pageId, [...(groups.get(pageId) ?? []), { index, edit }]);
  });
  const failed: number[] = [];
  for (const [pageId, items] of groups) {
    const page = await api<WikiPage>(apiPageHref(pageId));
    const { frontmatter, body } = splitFrontmatter(page.markdown);
    let text = body;
    for (const { index, edit } of items) {
      const from = reverse ? edit.revised : edit.original;
      const to = reverse ? edit.original : edit.revised;
      const range = locateInMarkdown(text, from);
      if (!range) { failed.push(index); continue; }
      text = text.slice(0, range.start) + to + text.slice(range.end);
    }
    if (text === body) continue;
    await api<SavePageResult>(apiPageHref(pageId), { method: "PUT", body: JSON.stringify({ markdown: frontmatter + text, expectedModifiedAt: page.modifiedAt }) });
  }
  return failed.sort((a, b) => a - b);
}

/** 采纳。信不改原信，只记下决定、由页面据此多出一个版本；主线和人物页原地改写。页面上找不到原文时返回对不上的那几条的序号。 */
export async function adoptRevision(run: WikiRun): Promise<{ failed: number[] }> {
  if (rewritesPage(run)) {
    const failed = await rewritePage(run, false);
    if (failed.length) return { failed };
  }
  await decideRevision(run.id, "adopted");
  return { failed: [] };
}

export async function keepRevision(run: WikiRun): Promise<void> {
  await decideRevision(run.id, "kept");
}

/** 撤销：主线和人物页把那几句改回原文；信去掉那个版本。页面后来又被改过、找不到改后的文字时返回对不上的那几条。 */
export async function undoRevision(run: WikiRun): Promise<{ failed: number[] }> {
  const decision = run.result?.revision?.decision;
  if (rewritesPage(run) && decision === "adopted") {
    const failed = await rewritePage(run, true);
    if (failed.length) return { failed };
  }
  await decideRevision(run.id, "undone");
  return { failed: [] };
}
