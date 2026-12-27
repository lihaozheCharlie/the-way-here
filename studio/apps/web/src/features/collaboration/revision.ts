import type { WikiRun } from "@the-way-here/shared";

/** Agent 把改写提议放在回答末尾的这两个标记之间；标记里的内容不给用户看，界面只显示「原文 / 改为」。 */
export const REVISION_START = "<page-revision>";
export const REVISION_END = "</page-revision>";

export type RevisionEdit = { original: string; revised: string; reason?: string };
export type RevisionRange = { start: number; end: number };

const MAX_EDITS = 8;
const MAX_EDIT_TEXT = 4000;

function parseJson(text: string): unknown {
  try { return JSON.parse(text); } catch { /* 模型偶尔会在 JSON 外再包一层说明，下面再找一次花括号。 */ }
  const braces = text.match(/\{[\s\S]*\}/);
  if (!braces) return undefined;
  try { return JSON.parse(braces[0]); } catch { return undefined; }
}

/** 这一轮回答里的改写提议。没有标记、不是 JSON、或没有一条完整的改写时返回 undefined。 */
export function parseRevisionEdits(answer: string | undefined): RevisionEdit[] | undefined {
  if (!answer) return undefined;
  const start = answer.lastIndexOf(REVISION_START);
  if (start < 0) return undefined;
  const end = answer.indexOf(REVISION_END, start);
  const body = end < 0 ? answer.slice(start + REVISION_START.length) : answer.slice(start + REVISION_START.length, end);
  const parsed = parseJson(body.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim()) as { edits?: unknown } | undefined;
  if (!parsed || !Array.isArray(parsed.edits)) return undefined;
  const edits = parsed.edits.slice(0, MAX_EDITS).flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const { original, revised, reason } = item as Record<string, unknown>;
    if (typeof original !== "string" || typeof revised !== "string") return [];
    const from = original.trim();
    const to = revised.trim();
    if (!from || !to || from === to || from.length > MAX_EDIT_TEXT || to.length > MAX_EDIT_TEXT) return [];
    return [{ original: from, revised: to, ...(typeof reason === "string" && reason.trim() ? { reason: reason.trim().slice(0, 400) } : {}) }];
  });
  return edits.length ? edits : undefined;
}

/** 回答里给人看的部分。流式输出到一半、只写出了起始标记的，也一并收掉。 */
export function stripRevisionBlock(answer: string): string {
  let visible = answer;
  let start = visible.indexOf(REVISION_START);
  while (start >= 0) {
    const end = visible.indexOf(REVISION_END, start);
    visible = end < 0 ? visible.slice(0, start) : visible.slice(0, start) + visible.slice(end + REVISION_END.length);
    start = visible.indexOf(REVISION_START);
  }
  for (let length = REVISION_START.length - 1; length > 0; length -= 1) {
    if (visible.endsWith(REVISION_START.slice(0, length))) { visible = visible.slice(0, -length); break; }
  }
  return visible.trimEnd();
}

export function splitFrontmatter(markdown: string): { frontmatter: string; body: string } {
  const match = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(markdown);
  return match ? { frontmatter: match[0], body: markdown.slice(match[0].length) } : { frontmatter: "", body: markdown };
}

const decorations = /[*_`>#~]/;
const bullet = /^(?:[-*+]|\d{1,3}[.)])\s+/;

/** 把 Markdown 压成便于比对的文字，并记下每个字在原文里的位置。链接只留显示的文字，`* _` 这类记号去掉，
 *  行首的项目符号和编号去掉，连续空白并成一个空格。Agent 照抄的是用户读到的文字，页面里是原始 Markdown，靠它在两者之间对上。 */
function normalizeWithMap(source: string): { text: string; map: number[]; tokens: Array<{ start: number; end: number }> } {
  let text = "";
  const map: number[] = [];
  const tokens: Array<{ start: number; end: number }> = [];
  const emit = (rawIndex: number, char: string) => { text += char; map.push(rawIndex); };
  const emitRange = (start: number, value: string) => { for (let index = 0; index < value.length; index += 1) emit(start + index, value[index]!); };
  let pendingSpace = -1;
  const flushSpace = () => { if (pendingSpace >= 0 && text && !text.endsWith(" ")) emit(pendingSpace, " "); pendingSpace = -1; };
  let at = 0;
  let lineStart = true;
  while (at < source.length) {
    const char = source[at]!;
    if (char === "\n") { if (pendingSpace < 0) pendingSpace = at; lineStart = true; at += 1; continue; }
    if (char === " " || char === "\t" || char === "\r") { if (pendingSpace < 0) pendingSpace = at; at += 1; continue; }
    if (lineStart) {
      lineStart = false;
      const item = bullet.exec(source.slice(at, at + 8));
      if (item) { at += item[0].length; pendingSpace = pendingSpace < 0 ? at - item[0].length : pendingSpace; continue; }
    }
    const slice = source.slice(at);
    let handled = false;
    const wiki = /^\[\[([^\]|]+?)(?:\|([^\]]+))?\]\]/.exec(slice);
    if (wiki) {
      const start = at;
      const end = at + wiki[0].length;
      const label = (wiki[2] ?? wiki[1]!).trim();
      flushSpace();
      emitRange(wiki[2] ? at + 2 + wiki[1]!.length + 1 + (wiki[2].length - wiki[2].trimStart().length) : at + 2, label);
      tokens.push({ start, end });
      at = end;
      handled = true;
    }
    const page = !handled ? /^\[([^\]]*)\]\([^)]*\)/.exec(slice) : null;
    if (page) {
      const start = at;
      const end = at + page[0].length;
      const label = page[1]!.trim();
      flushSpace();
      emitRange(at + 1 + (page[1]!.length - page[1]!.trimStart().length), label);
      tokens.push({ start, end });
      at = end;
      handled = true;
    }
    const bold = !handled ? /^\*\*([^*]+)\*\*/.exec(slice) : null;
    if (bold) {
      flushSpace();
      emitRange(at + 2, bold[1]!);
      tokens.push({ start: at, end: at + bold[0].length });
      at += bold[0].length;
      handled = true;
    }
    const code = !handled ? /^`([^`]+)`/.exec(slice) : null;
    if (code) {
      flushSpace();
      emitRange(at + 1, code[1]!);
      tokens.push({ start: at, end: at + code[0].length });
      at += code[0].length;
      handled = true;
    }
    if (handled) continue;
    if (decorations.test(char)) { at += 1; continue; }
    flushSpace();
    emit(at, char);
    at += 1;
  }
  return { text, map, tokens };
}

/** 一句用户读到的文字在 Markdown 里的位置。先按原样找，找不到再按压缩后的文字找；对不上返回 undefined。
 *  命中的一段只要伸进了链接、加粗这类记号里，就把整个记号一起包进来，替换时不会留下半个括号或星号。 */
export function locateInMarkdown(source: string, needle: string): RevisionRange | undefined {
  const wanted = needle.trim();
  if (!wanted) return undefined;
  const exact = source.indexOf(wanted);
  if (exact >= 0) return { start: exact, end: exact + wanted.length };
  const target = normalizeWithMap(wanted).text.trim();
  if (!target) return undefined;
  const normalized = normalizeWithMap(source);
  const found = normalized.text.indexOf(target);
  if (found < 0) return undefined;
  let start = normalized.map[found]!;
  let end = normalized.map[found + target.length - 1]! + 1;
  for (const token of normalized.tokens) {
    if (start > token.start && start < token.end) start = token.start;
    if (end > token.start && end < token.end) end = token.end;
  }
  return { start, end };
}

/** 只改正文里的对应文字，页面属性（开头的 --- 区）原样保留。对不上的那几条不改，返回它们的序号。 */
export function applyRevisionEdits(markdown: string, edits: RevisionEdit[], reverse = false): { markdown: string; failed: number[] } {
  const { frontmatter, body } = splitFrontmatter(markdown);
  let text = body;
  const failed: number[] = [];
  edits.forEach((edit, index) => {
    const from = reverse ? edit.revised : edit.original;
    const to = reverse ? edit.original : edit.revised;
    const range = locateInMarkdown(text, from);
    if (!range) { failed.push(index); return; }
    text = text.slice(0, range.start) + to + text.slice(range.end);
  });
  return { markdown: frontmatter + text, failed };
}

/** 某个位置所在的段落从第几行开始（从 1 数）。列表里的一项从它自己那一行开始。 */
export function blockStartLine(markdown: string, offset: number): number {
  const lines = markdown.slice(0, offset).split("\n");
  let index = lines.length - 1;
  if (bullet.test(lines[index] ?? "")) return index + 1;
  while (index > 0 && (lines[index - 1] ?? "").trim() !== "") index -= 1;
  return index + 1;
}

/** 两段文字哪里不一样：一样的前后缀分开，中间是删掉的和加上的。采纳卡片上用它标出改动。 */
export function textDiff(before: string, after: string): { prefix: string; removed: string; added: string; suffix: string } {
  let head = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) head += 1;
  let tail = 0;
  while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1;
  return { prefix: before.slice(0, head), removed: before.slice(head, before.length - tail), added: after.slice(head, after.length - tail), suffix: before.slice(before.length - tail) };
}

export function revisionEditsOf(run: Pick<WikiRun, "outputTarget" | "result">): RevisionEdit[] | undefined {
  return run.outputTarget?.kind === "page-revision" ? parseRevisionEdits(run.result?.finalAnswer) : undefined;
}
