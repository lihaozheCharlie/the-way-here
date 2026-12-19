import { readExternalSource, isExternalSourcePath, contentBase, resolveContentPath } from "@the-way-here/wiki-core";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { StartAgentExecution } from "../types.js";
import { createHash, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { lstat, mkdir, readFile, readdir, realpath, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { VaultConfig, WikiRun } from "@the-way-here/shared";
import type { WikiIndex } from "@the-way-here/wiki-core";
import { searchWiki } from "../../../services/wiki-search.js";
import { executableTool } from "../../../services/bundled-tools.js";
import { createShellTool, sandboxAvailable } from "../../../services/command-sandbox.js";

const maxReadBytes = 1_000_000;
const maxListedFiles = 500;
const maxSearchedFiles = 5_000;
const maxFullReadChars = 20_000;
const maxRangeLines = 2_000;
const maxRangeChars = 50_000;
const excerptHeadLines = 40;
const excerptTailLines = 60;
const excerptPartChars = 6_000;
const searchLinesPerFile = 5;
const searchLineChars = 240;
const searchResultChars = 12_000;
const maxEdits = 20;
const binaryFileNote = "这是二进制文件（图片、音视频、PDF 等），read_file 只能读取文本文件";
const sourceNoteProtection = "来源目录里的原始笔记只能改 frontmatter 和 `## 状态追踪`、`## 相关日记`、`## 关联` 三个区块，正文必须原样保留";
const pipelineHeading = /^##\s+(?:状态追踪|相关日记|关联)\s*$/;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export function createPiTools(
  options: {
    strictReadOnly?: boolean;
    knowledgeEvidence?: StartAgentExecution["knowledgeEvidence"];
    knowledgeIndex?: WikiIndex;
    cwd: string;
    config: VaultConfig;
    mode: Exclude<WikiRun["mode"], "validate">;
  },
  shell = sandboxAvailable(),
): AgentTool[] {
  if (options.knowledgeIndex && options.knowledgeIndex.config.knowledgeBaseId !== options.config.knowledgeBaseId) {
    throw new Error("检索索引与本轮绑定的知识库不一致");
  }
  if (options.knowledgeEvidence) {
    const bound = options.knowledgeEvidence;
    // Host supplies paths and identity. Model parameters cannot change the snapshot or executable.
    return [{
      name: "read_knowledge_evidence", label: "读取冻结知识资料",
      description: "仅检索本次冻结资料：overview 入口，search 关键词，read 带行号段落，neighbors 双链，chronology 按日期的记录时间线，person 某人物/实体按时间排列的提及。填写简短目的并按总数分页。",
      parameters: Type.Object({
        action: Type.Union([Type.Literal("overview"),Type.Literal("search"),Type.Literal("read"),Type.Literal("neighbors"),Type.Literal("chronology"),Type.Literal("person")]),
        purpose: Type.String({minLength:1,maxLength:300}),
        page: Type.Optional(Type.String()), terms: Type.Optional(Type.Array(Type.String())),
        start: Type.Optional(Type.Integer({minimum:1})), offset: Type.Optional(Type.Integer({minimum:0})),
        limit: Type.Optional(Type.Integer({minimum:1,maximum:200})),
        exclude: Type.Optional(Type.Array(Type.String({minLength:1,maxLength:120}),{maxItems:5})),
      }),
      execute: async (_callId, params) => {
        const p = params as {action:string; purpose:string; page?:string; terms?:string[]; start?:number; offset?:number; limit?:number; exclude?:string[]};
        const reader = process.env.TWH_BUNDLED_ENGINE ? executableTool("knowledge-engine/skills/common/retrieval/scripts/evidence_reader.py", options.cwd) : bound.reader;
        const args = [reader,"--file",bound.file,"--knowledge-base",bound.knowledgeBaseId,"--hash",bound.inputHash,"--action",p.action,"--purpose",p.purpose];
        if (p.page !== undefined) args.push("--page",p.page);
        for (const field of ["start","offset","limit"] as const) if (p[field] !== undefined) args.push(`--${field}`,String(p[field]));
        if (p.terms?.length) args.push("--terms",...p.terms);
        if (p.exclude?.length) args.push("--exclude",...p.exclude);
        const {stdout} = await promisify(execFile)(process.env.TWH_BUNDLED_PYTHON || "python3",args,{cwd:options.cwd,maxBuffer:4_000_000,timeout:30_000});
        return textResult(stdout,JSON.parse(stdout));
      },
    }];
  }
  const access = new WorkspaceAccess(options.cwd, options.config);
  const tools: AgentTool[] = [
    ...(options.knowledgeIndex ? [{
      name: "search_wiki",
      label: "检索当前知识库",
      description: "需要用已有知识回答时，先把用户的问题改写成 1–3 个具体的实体、别名或短语，再传入 queries。不要直接传入整句用户原话。返回少量候选页面和命中片段；片段只用于定位，回答重要结论前用 read_file 核对原文。任务规则要求不读某类页面时（如写信不读旧回信），把路径片段传给 exclude（如 \"12 近况对话\"），这些页面连片段一起不返回。闲聊不要调用。",
      parameters: Type.Object({
        queries: Type.Array(Type.String({ minLength: 1, maxLength: 100 }), { minItems: 1, maxItems: 3 }),
        exclude: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 120 }), { maxItems: 5 })),
      }),
      execute: async (_callId: string, params: unknown) => {
        const { queries, exclude } = params as { queries: string[]; exclude?: string[] };
        const hits = searchWiki(options.knowledgeIndex!, queries, 8, exclude ?? []);
        return textResult(JSON.stringify(hits), { count: hits.length, queries, exclude: exclude ?? [] });
      },
    } satisfies AgentTool] : []),
    {
      name: "list_files",
      label: "列出知识文件",
      description: "列出当前知识库允许读取的 Markdown 和文本文件，返回工作区相对路径。文件太多时只给出各目录的文件数；用 path 传入目录或路径片段（如 \"04 反复循环\"、\"knowledge-engine/skills\"）后再列出其中的文件。",
      parameters: Type.Object({
        path: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: maxListedFiles })),
      }),
      execute: async (_callId: string, params: unknown) => {
        const { path: fragment, limit } = params as { path?: string; limit?: number };
        const files = await access.listFiles();
        const scoped = scopeFiles(files, fragment);
        const cap = limit ?? maxListedFiles;
        let text: string;
        let listed: string[];
        if (scoped.length <= cap) {
          listed = scoped;
          text = listed.join("\n") || "没有找到文件。";
        } else if (fragment) {
          listed = scoped.slice(0, cap);
          text = `共 ${scoped.length} 个文件，只列出前 ${listed.length} 个；请把 path 写得更具体。\n${listed.join("\n")}`;
        } else {
          listed = [];
          text = `可读取的文件共 ${files.length} 个，超过单次上限 ${maxListedFiles} 个，未逐个列出。各目录的文件数：\n${access.directorySummary(files)}\n用 path 指定目录或路径片段后可列出具体文件。`;
        }
        return textResult(text, { count: listed.length, total: scoped.length });
      },
    },
    {
      name: "search_text",
      label: "全文兜底搜索",
      description: "在允许读取的文件里按行查找，用于定位 Skills、Tools 或文件，或在 search_wiki 未命中后做精确兜底。query 按空白拆成多个词，同一行必须包含全部词（不区分大小写，按字面匹配，不支持引号、布尔式或 type: xxx 这类字段写法）。path 可限定路径片段（如 \"12 近况对话\"）。结果按文件汇总，每个文件只列前几行。",
      parameters: Type.Object({
        query: Type.String({ minLength: 1, maxLength: 300 }),
        path: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
      }),
      execute: async (_callId: string, params: unknown) => {
        const { query, path: fragment } = params as { query: string; path?: string };
        const search = await access.search(query, fragment);
        return textResult(search.text, { count: search.matches, files: search.files });
      },
    },
    {
      name: "read_file",
      label: "读取知识文件",
      description: "读取一个允许范围内的文本文件，返回包含 path、content、sha256、totalLines 的 JSON。不超过两万字符的文件返回全文；更大的文件默认只返回开头和结尾各一段，并在 content 里标明省略的行。用 offset（起始行，从 1 起）和 limit（行数）可以分段读取任意范围，看日志、总览这类长文件的结尾时直接读最后几十行。edit_file 和 append_file 只要求读过文件的一部分；write_file 整体替换前必须读全文。",
      parameters: Type.Object({
        path: Type.String({ minLength: 1 }),
        offset: Type.Optional(Type.Integer({ minimum: 1 })),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: maxRangeLines })),
      }),
      execute: async (_callId: string, params: unknown) => {
        const { path: requestedPath, offset, limit } = params as { path: string; offset?: number; limit?: number };
        const result = await access.read(String(requestedPath));
        const view = viewLines(result.content, result.totalLines, offset, limit);
        access.noteRead(result.path, result.sha256, result.totalLines, view.ranges);
        return textResult(JSON.stringify({ path: result.path, content: view.content, sha256: result.sha256, totalLines: result.totalLines, ...view.meta }), { path: result.path, sha256: result.sha256 });
      },
    },
  ];
  // Where the system sandbox exists, Skills run their command-line tools through it.
  if (shell) tools.push(createShellTool({ cwd: options.cwd, config: options.config, writable: !options.strictReadOnly && options.mode !== "read" }));
  if (!options.strictReadOnly && options.mode !== "read") {
    tools.push({
      name: "edit_file",
      label: "局部修改知识文件",
      description: "修改已有文件的一小部分。edits 里每项的 oldText 必须与文件中某段文字完全一致（含空白和标点）并且只出现一次，它会被替换成 newText；多项按顺序一次写入，全部命中才生效。适合改一行、插入一段。path 需先 read_file 读取（可只读片段），并填入返回的 sha256。" + sourceNoteProtection + "。",
      parameters: Type.Object({
        path: Type.String({ minLength: 1 }),
        expectedSha256: Type.String(),
        edits: Type.Array(Type.Object({ oldText: Type.String({ minLength: 1 }), newText: Type.String() }), { minItems: 1, maxItems: maxEdits }),
      }),
      executionMode: "sequential",
      execute: async (_callId: string, params: unknown) => {
        const { path: requestedPath, expectedSha256, edits } = params as { path: string; expectedSha256: string; edits: TextEdit[] };
        const list = edits.map((edit) => ({ oldText: String(edit.oldText), newText: String(edit.newText) }));
        const result = await access.edit(String(requestedPath), String(expectedSha256), list);
        return textResult(`已修改 ${result.path}（${list.length} 处替换）。新的 sha256：${result.sha256}`, result);
      },
    }, {
      name: "append_file",
      label: "追加到知识文件末尾",
      description: "把 content 追加到一个 Wiki/来源目录中文本的末尾，不改动已有内容；文件不存在时新建。给构建日志加条目用它，条目之间空的那一行要自己带在 content 开头。已有文件需先 read_file（可只读结尾），并填入返回的 sha256。" + sourceNoteProtection + "。",
      parameters: Type.Object({
        path: Type.String({ minLength: 1 }),
        content: Type.String({ minLength: 1 }),
        expectedSha256: Type.Optional(Type.String()),
      }),
      executionMode: "sequential",
      execute: async (_callId: string, params: unknown) => {
        const { path: requestedPath, content, expectedSha256 } = params as { path: string; content: string; expectedSha256?: string };
        const result = await access.append(String(requestedPath), String(content), expectedSha256 ? String(expectedSha256) : undefined);
        return textResult(`已追加到 ${result.path}。新的 sha256：${result.sha256}`, result);
      },
    }, {
      name: "write_file",
      label: "写入知识文件",
      description: "创建新文件，或整体替换一个 Wiki/来源目录中的文本文件。整体替换已有文件前，必须在本次任务中完整读取过它（未省略，或已分段读全），并提供最近 read_file 返回的 sha256，填入 expectedSha256；只改局部请用 edit_file 或 append_file。不能修改 AGENTS.md、Skills、Tools 或产品代码。" + sourceNoteProtection + "。",
      parameters: Type.Object({
        path: Type.String({ minLength: 1 }),
        content: Type.String(),
        expectedSha256: Type.Optional(Type.String()),
      }),
      executionMode: "sequential",
      execute: async (_callId: string, params: unknown) => {
        const { path: requestedPath, content, expectedSha256 } = params as { path: string; content: string; expectedSha256?: string };
        const result = await access.write(String(requestedPath), String(content), expectedSha256 ? String(expectedSha256) : undefined);
        return textResult(`已写入 ${result.path}。新的 sha256：${result.sha256}`, result);
      },
    });
  }
  return tools;
}

function textResult(text: string, details: unknown) {
  return { content: [{ type: "text" as const, text }], details };
}

type ReadRange = [number, number];
type TextEdit = { oldText: string; newText: string };
type ReadView = { content: string; ranges: ReadRange[]; meta: Record<string, number | boolean> };
type Mutation = { path: string; key: string; sha256: string; bytes: number };

function scopeFiles(files: string[], fragment?: string): string[] {
  if (!fragment) return files;
  const needle = fragment.trim().toLocaleLowerCase();
  return files.filter((file) => file.toLocaleLowerCase().includes(needle));
}

function splitLines(content: string): string[] {
  const lines = content.split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Takes lines from the start within maxChars. A line longer than that is cut to size and reported, so one line can never blow the budget. */
function takeLines(lines: string[], maxChars: number): { lines: string[]; cut: boolean; longLine: boolean } {
  const taken: string[] = [];
  let chars = 0;
  for (const line of lines) {
    const shown = line.length > maxChars ? line.slice(0, maxChars) : line;
    if (taken.length && chars + shown.length + 1 > maxChars) break;
    taken.push(shown);
    chars += shown.length + 1;
    if (shown.length < line.length) return { lines: taken, cut: true, longLine: true };
  }
  return { lines: taken, cut: taken.length < lines.length, longLine: false };
}

function takeLastLines(lines: string[], maxChars: number): { lines: string[]; cut: boolean; longLine: boolean } {
  const part = takeLines([...lines].reverse(), maxChars);
  return { lines: part.lines.reverse(), cut: part.cut, longLine: part.longLine };
}

/** Picks what read_file shows. A range counts toward a complete read only when none of its lines was cut. */
function viewLines(content: string, totalLines: number, offset?: number, limit?: number): ReadView {
  const lines = splitLines(content);
  if (offset !== undefined || limit !== undefined) {
    const start = offset ?? 1;
    if (start > totalLines) throw new Error(`起始行 ${start} 超出文件范围（共 ${totalLines} 行）`);
    const end = Math.min(start - 1 + (limit ?? totalLines), totalLines);
    const part = takeLines(lines.slice(start - 1, end), maxRangeChars);
    const last = start + part.lines.length - 1;
    const meta: Record<string, number | boolean> = { offset: start, lines: part.lines.length };
    if (part.cut) Object.assign(meta, { truncated: true, nextOffset: last + 1 });
    if (part.longLine) meta.longLineTruncated = true;
    const notes = [
      ...(last < totalLines ? [`文件共 ${totalLines} 行`] : []),
      ...(part.cut ? [`从 offset=${last + 1} 继续`] : []),
      ...(part.longLine ? ["过长的行只显示了开头部分"] : []),
    ];
    const note = notes.length ? `\n\n[已显示第 ${start}–${last} 行；${notes.join("；")}]` : "";
    return { content: part.lines.join("\n") + note, ranges: part.cut ? [] : [[start, last]], meta };
  }
  if (content.length <= maxFullReadChars) return { content, ranges: [[1, totalLines]], meta: {} };
  const head = takeLines(lines.slice(0, excerptHeadLines), excerptPartChars);
  const tail = takeLastLines(lines.slice(-excerptTailLines), excerptPartChars);
  const tailStart = lines.length - tail.lines.length + 1;
  if (tailStart <= head.lines.length && !head.cut && !tail.cut) return { content, ranges: [[1, totalLines]], meta: {} };
  const gap = tailStart > head.lines.length ? `第 ${head.lines.length + 1}–${tailStart - 1} 行未显示：` : "";
  const cutNote = head.longLine || tail.longLine ? "；过长的行已截短" : "";
  const skipped: ReadRange[] = [];
  if (!head.longLine) skipped.push([1, head.lines.length]);
  if (!tail.longLine) skipped.push([tailStart, totalLines]);
  return {
    content: `${head.lines.join("\n")}\n\n……（${gap}文件共 ${totalLines} 行、${content.length} 字符；用 offset 和 limit 分段读取${cutNote}）……\n\n${tail.lines.join("\n")}`,
    ranges: skipped,
    meta: { excerpt: true },
  };
}

function mergeRanges(ranges: ReadRange[]): ReadRange[] {
  const merged: ReadRange[] = [];
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

function countOccurrences(content: string, needle: string): number {
  return needle ? content.split(needle).length - 1 : 0;
}

/** Character bigrams in common, so a line that differs by a digit or a punctuation mark still ranks first. */
function similarity(left: string, right: string): number {
  const grams = (text: string) => new Set(Array.from({ length: Math.max(text.length - 1, 1) }, (_, index) => text.slice(index, index + 2)));
  const mine = grams(left);
  const theirs = grams(right);
  let shared = 0;
  for (const gram of mine) if (theirs.has(gram)) shared += 1;
  return 2 * shared / (mine.size + theirs.size);
}

/** Points at the line the model most likely meant to quote and at where its text stops matching, so it can copy the exact text instead of hunting for the difference. */
function nearestLine(content: string, oldText: string): string {
  const wanted = oldText.trim().split("\n")[0]!.trim();
  if (!wanted) return "";
  let best = { line: 0, from: 0, text: "", score: 0 };
  let from = 0;
  for (const [index, line] of content.split("\n").entries()) {
    const score = similarity(line.trim(), wanted);
    if (score > best.score) best = { line: index + 1, from, text: line, score };
    from += line.length + 1;
  }
  if (!best.line || best.score < 0.5) return firstDifference(content, oldText);
  // The quote starts on that line and may run on past it.
  const difference = firstDifference(content.slice(best.from), oldText) || firstDifference(content, oldText);
  return `文件里最接近的是第 ${best.line} 行：${JSON.stringify(best.text)}；照抄这一行，或用 read_file 的 offset=${best.line} 读取附近几行。${difference}`;
}

/** Where oldText stops matching the text: the longest start of it the text holds, when that is long enough to be where the model quoted from. */
function firstDifference(text: string, oldText: string): string {
  let shared = 0;
  while (shared < oldText.length && text.includes(oldText.slice(0, shared + 1))) shared += 1;
  if (shared < 4) return "";
  const at = text.indexOf(oldText.slice(0, shared));
  return `oldText 从第 ${shared + 1} 个字符开始对不上：文件里是 ${JSON.stringify(restOfLine(text, at + shared))}，oldText 写的是 ${JSON.stringify(restOfLine(oldText, shared))}。`;
}

/** What follows a position, as far as the end of its line. */
function restOfLine(text: string, from: number): string {
  const end = text.indexOf("\n", from);
  return text.slice(from, end === -1 ? from + 80 : Math.min(end + 1, from + 80));
}

/** Text only: binary content would otherwise reach the model as up to a megabyte of noise. */
async function readText(target: string): Promise<string> {
  const bytes = await readFile(target);
  if (bytes.includes(0)) throw new Error(binaryFileNote);
  try {
    return utf8.decode(bytes);
  } catch {
    throw new Error(binaryFileNote);
  }
}

/** Source notes are evidence. Outside the frontmatter and the pipeline sections nothing may change, neither by rewriting nor by appending. */
function assertNarrativeKept(before: string, after: string): void {
  if (narrative(before) !== narrative(after)) {
    throw new Error("原始笔记的正文不能改写或续写：只能修改 frontmatter，以及添加或修改 `## 状态追踪`、`## 相关日记`、`## 关联` 区块");
  }
}

function narrative(text: string): string {
  let body = text;
  if (text.startsWith("---\n")) {
    const end = text.indexOf("\n---\n", 4);
    if (end !== -1) body = text.slice(end + 5);
  }
  const lines = body.split("\n");
  const cut = lines.findIndex(line => pipelineHeading.test(line));
  return (cut === -1 ? body : lines.slice(0, cut).join("\n")).trim();
}

class WorkspaceAccess {
  private readonly root: string;
  private readonly readableDirs: string[];
  private readonly readableFiles: string[];
  private readonly writableDirs: string[];
  private readonly sourceRoot: string;
  private readonly reads = new Map<string, { sha256: string; totalLines: number; ranges: ReadRange[] }>();

  constructor(cwd: string, private readonly config: VaultConfig) {
    this.root = canonicalPath(path.resolve(cwd));
    const base = canonicalPath(contentBase(this.root, this.config));
    const contentPath = (entry: string) => {
      const target = canonicalPath(resolveContentPath(this.root, this.config, entry));
      if (!inside(target, base)) throw new Error(`配置路径超出内容根：${entry}`);
      return target;
    };
    this.readableDirs = [config.paths.wiki, config.paths.sources].map(contentPath).concat([config.paths.skills, config.paths.tools].map((entry) => configuredPath(this.root, entry)));
    this.readableDirs.push(...(config.sourceConnections || []).map(item => item.path));
    this.readableFiles = [configuredPath(this.root, config.paths.agentInstructions)];
    this.writableDirs = [config.paths.wiki, config.paths.sources].map(contentPath);
    this.writableDirs.push(...(config.sourceConnections || []).filter(item => item.aiWritable).map(item => item.path));
    this.sourceRoot = contentPath(config.paths.sources);
  }

  async listFiles(limit = maxSearchedFiles): Promise<string[]> {
    const files: string[] = [];
    for (const root of this.readableDirs) await this.walk(root, files, limit);
    for (const file of this.readableFiles) {
      try {
        if ((await stat(file)).isFile()) files.push(this.relative(file));
      } catch {}
    }
    return [...new Set(files)].sort().slice(0, limit);
  }

  directorySummary(files: string[]): string {
    const lines: string[] = [];
    for (const root of [...this.readableDirs, ...this.readableFiles]) {
      const display = this.relative(root);
      if (!this.readableDirs.includes(root)) {
        if (files.includes(display)) lines.push(display);
        continue;
      }
      const prefix = `${display}/`;
      const inside = files.filter((file) => file.startsWith(prefix));
      if (!inside.length) continue;
      const counts = new Map<string, number>();
      for (const file of inside) {
        const rest = file.slice(prefix.length);
        const name = rest.includes("/") ? rest.slice(0, rest.indexOf("/")) : "（根目录）";
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
      lines.push(`${display}（${inside.length}）：${[...counts].map(([name, count]) => `${name} ${count}`).join(" · ")}`);
    }
    return lines.join("\n");
  }

  async search(query: string, fragment?: string): Promise<{ text: string; matches: number; files: number }> {
    const needles = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    if (!needles.length) throw new Error("请提供要查找的词");
    const lines: string[] = [];
    let matches = 0, filesWithHits = 0, shownMatches = 0, chars = 0, truncated = false;
    for (const relativePath of scopeFiles(await this.listFiles(), fragment)) {
      let content: string;
      try {
        content = (await this.read(relativePath)).content;
      } catch {
        continue;
      }
      const shown: string[] = [];
      let count = 0;
      for (const [index, line] of content.split(/\r?\n/).entries()) {
        const lower = line.toLocaleLowerCase();
        if (!needles.every((needle) => lower.includes(needle))) continue;
        count += 1;
        if (shown.length < searchLinesPerFile) shown.push(`${relativePath}:${index + 1}: ${line.trim().slice(0, searchLineChars)}`);
      }
      if (!count) continue;
      matches += count;
      filesWithHits += 1;
      if (chars >= searchResultChars) {
        truncated = true;
        continue;
      }
      const block = [`${relativePath}（${count} 处）`, ...shown.map((hit) => `  ${hit}`)];
      lines.push(...block);
      chars += block.reduce((sum, line) => sum + line.length + 1, 0);
      shownMatches += shown.length;
    }
    if (!filesWithHits) return { text: "没有找到匹配内容。多个词须出现在同一行，且按字面匹配；可以减少词、去掉 path，或改用 search_wiki。", matches: 0, files: 0 };
    const note = truncated || shownMatches < matches ? `\n\n（共 ${filesWithHits} 个文件、${matches} 处命中，以上只列出了一部分；请用 path 缩小范围或增加关键词）` : "";
    return { text: lines.join("\n") + note, matches, files: filesWithHits };
  }

  async read(relativePath: string): Promise<{ path: string; content: string; sha256: string; totalLines: number }> {
    const target = await this.resolveReadable(relativePath);
    const info = await stat(target);
    if (!info.isFile()) throw new Error("只能读取文件");
    if (info.size > maxReadBytes) throw new Error("文件过大，无法通过 Agent 工具读取");
    const reference = await readText(target);
    const external = await readExternalSource(this.root, this.config, this.relative(target), reference);
    const content = external?.content ?? reference;
    return { path: this.relative(target), content, sha256: hash(content), totalLines: splitLines(content).length };
  }

  noteRead(key: string, sha256: string, totalLines: number, ranges: ReadRange[]): void {
    const previous = this.reads.get(key);
    const known = previous?.sha256 === sha256 && previous.totalLines === totalLines ? previous.ranges : [];
    this.reads.set(key, { sha256, totalLines, ranges: mergeRanges([...known, ...ranges]) });
  }

  async write(relativePath: string, content: string, expectedSha256?: string): Promise<{ path: string; sha256: string; bytes: number }> {
    const result = await this.mutate(relativePath, expectedSha256, (_current, key, exists) => {
      const record = this.reads.get(key);
      const complete = record !== undefined && record.sha256 === expectedSha256 && record.ranges.length === 1 && record.ranges[0]![0] === 1 && record.ranges[0]![1] === record.totalLines;
      if (exists && !complete) throw new Error("整体替换前必须先完整读取该文件：不带 offset 和 limit 读取，或分段读完全部行；只改局部请用 edit_file 或 append_file");
      return content;
    });
    const totalLines = splitLines(content).length;
    this.noteRead(result.key, result.sha256, totalLines, [[1, totalLines]]);
    return { path: result.path, sha256: result.sha256, bytes: result.bytes };
  }

  async edit(relativePath: string, expectedSha256: string, edits: TextEdit[]): Promise<Mutation> {
    return this.mutate(relativePath, expectedSha256, (current, _key, exists) => {
      if (!exists) throw new Error("文件不存在；新建文件请用 write_file");
      let next = current;
      const problems: string[] = [];
      edits.forEach((edit, index) => {
        const found = countOccurrences(next, edit.oldText);
        if (found === 0) {
          problems.push(`第 ${index + 1} 处修改没有找到 oldText。${nearestLine(next, edit.oldText)}`);
          return;
        }
        if (found > 1) problems.push(`第 ${index + 1} 处修改的 oldText 出现了 ${found} 次；请多带一些上下文让它唯一`);
        // A missed edit leaves later ones to be checked against unchanged text, which is what the model has in hand.
        if (problems.length) return;
        next = next.replace(edit.oldText, () => edit.newText);
      });
      if (problems.length) throw new Error(problems.join("\n"));
      return next;
    });
  }

  async append(relativePath: string, content: string, expectedSha256?: string): Promise<Mutation> {
    return this.mutate(relativePath, expectedSha256, (current) => {
      const next = (current && !current.endsWith("\n") ? `${current}\n` : current) + content;
      // A file that ended with a newline still does, unless the appended text is not meant to end one.
      return !next.endsWith("\n") && (!current || current.endsWith("\n")) ? `${next}\n` : next;
    });
  }

  /** Resolves the target under the write rules, checks concurrency, then atomically replaces it with the transformed content. */
  async mutate(relativePath: string, expectedSha256: string | undefined, transform: (current: string, key: string, exists: boolean) => string): Promise<Mutation> {
    let target = this.resolveLexical(relativePath);
    // External sources are read through their reference file, so coverage is keyed by that reference.
    const referenceKey = this.relative(canonicalPath(target));
    const externalPath = isExternalSourcePath(this.relative(target), this.config);
    if (externalPath) {
      const reference = await readFile(target, "utf8");
      const external = await readExternalSource(this.root, this.config, this.relative(target), reference);
      if (external?.externalSource.status !== "available") throw new Error("原文件不可用");
      target = external.externalSource.originalPath;
    };
    if (!this.writableDirs.some((root) => inside(target, root))) throw new Error("写入路径不在当前知识库允许目录内");
    let exists = false;
    let resolved: string | undefined;
    try {
      const existing = await lstat(target);
      if (existing.isSymbolicLink() || !existing.isFile()) throw new Error("目标必须是普通文件");
      exists = true;
      resolved = await realpath(target);
      if (!this.writableDirs.some((root) => inside(resolved!, root))) throw new Error("目标文件通过链接超出允许目录");
    } catch (error: any) {
      if (error?.code !== "ENOENT") throw error;
    }
    const key = externalPath ? referenceKey : this.relative(resolved ?? target);
    let current = "";
    if (exists) {
      if (!expectedSha256) throw new Error("修改已有文件前必须先读取，并提供 expectedSha256");
      current = await readFile(target, "utf8");
      if (hash(current) !== expectedSha256) throw new Error("文件已被其他操作修改，请重新读取后再写入");
    }
    const next = transform(current, key, exists);
    if (exists && inside(resolved ?? target, this.sourceRoot)) assertNarrativeKept(current, next);
    if (Buffer.byteLength(next, "utf8") > maxReadBytes) throw new Error("写入内容过大");
    await this.assertSafeParent(path.dirname(target));
    await mkdir(path.dirname(target), { recursive: true });
    const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(temporary, next, "utf8");
    await rename(temporary, target);
    this.reads.delete(key);
    return { path: this.relative(target), key, sha256: hash(next), bytes: Buffer.byteLength(next, "utf8") };
  }

  private async walk(directory: string, files: string[], limit: number): Promise<void> {
    if (files.length >= limit) return;
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= limit || entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) await this.walk(target, files, limit);
      else if (entry.isFile() && /\.(md|txt|json|ya?ml)$/i.test(entry.name)) files.push(this.relative(target));
    }
  }

  private async resolveReadable(relativePath: string): Promise<string> {
    const target = this.resolveLexical(relativePath);
    let resolved: string;
    try {
      resolved = await realpath(target);
    } catch (error: any) {
      // The run prompt names the workspace's own files (AGENTS.md, Skills, tools) relative to the workspace root, so a
      // relative path missing from a separate content base is read there. Writes are not.
      if (path.isAbsolute(relativePath) || contentBase(this.root, this.config) === this.root || error?.code !== "ENOENT") throw error;
      resolved = await realpath(this.resolveLexical(path.join(this.root, relativePath)));
    }
    if (!this.readableDirs.some((root) => inside(resolved, root)) && !this.readableFiles.includes(resolved)) throw new Error("读取路径不在允许范围内");
    return resolved;
  }

  private resolveLexical(relativePath: string): string {
    if (path.isAbsolute(relativePath)) {
      // Files outside the content base (Skills, tools, a connection) are listed by absolute path, so they are read by it too.
      // The content base is named by absolute path as well: as the run prompt spells it and as list_files reports it.
      const base = contentBase(this.root, this.config);
      const anchor = [this.root, base, canonicalPath(base), ...(this.config.sourceConnections || []).map(item => item.path)].find(root => inside(relativePath, root));
      if (!anchor) throw new Error(`文件路径必须相对内容根（${base}）或位于工作区、已打开目录内`);
      this.assertNoHiddenSegments(path.relative(anchor, relativePath));
      return relativePath;
    }
    const base = contentBase(this.root, this.config);
    const target = path.resolve(base, relativePath);
    if (!inside(target, base)) throw new Error("文件路径超出内容根");
    this.assertNoHiddenSegments(path.relative(base, target));
    return target;
  }

  /** Dot entries hold app and repository state (`.git`, `.obsidian`), not knowledge the model should touch. */
  private assertNoHiddenSegments(relative: string): void {
    if (relative.split(path.sep).some(segment => segment.startsWith("."))) throw new Error("不能读写以 . 开头的隐藏文件或目录");
  }

  private async assertSafeParent(directory: string): Promise<void> {
    let candidate = directory;
    while (true) {
      try {
        const resolved = await realpath(candidate);
        if (!this.writableDirs.some((root) => inside(resolved, root))) throw new Error("写入目录通过链接超出允许范围");
        return;
      } catch (error: any) {
        if (error?.code !== "ENOENT") throw error;
        const parent = path.dirname(candidate);
        if (parent === candidate) throw new Error("无法解析写入目录");
        candidate = parent;
      }
    }
  }

  private relative(target: string): string {
    const base = contentBase(this.root, this.config);
    return inside(target, base) ? path.relative(base, target).split(path.sep).join("/") : target;
  }
}

function inside(target: string, root: string): boolean {
  return target === root || target.startsWith(`${root}${path.sep}`);
}

function hash(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

function configuredPath(root: string, relativePath: string): string {
  const target = canonicalPath(path.resolve(root, relativePath));
  if (!inside(target, root)) throw new Error(`配置路径通过链接超出工作区：${relativePath}`);
  return target;
}

function canonicalPath(target: string): string {
  try {
    return realpathSync(target);
  } catch {
    return target;
  }
}
