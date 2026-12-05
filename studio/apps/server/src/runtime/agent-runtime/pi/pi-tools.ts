import { readExternalSource, isExternalSourcePath, contentBase, resolveContentPath } from "@the-way-here/wiki-core";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { StartAgentExecution } from "../types.js";
import { createHash, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { lstat, mkdir, readFile, readdir, realpath, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Type } from "@earendil-works/pi-ai";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { VaultConfig, WikiRun } from "@the-way-here/shared";
import type { WikiIndex } from "@the-way-here/wiki-core";
import { searchWiki } from "../../../services/wiki-search.js";
import { executableTool } from "../../../services/bundled-tools.js";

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

export function createPiTools(options: {
  strictReadOnly?: boolean;
  knowledgeEvidence?: StartAgentExecution["knowledgeEvidence"];
  knowledgeIndex?: WikiIndex;
  cwd: string;
  config: VaultConfig;
  mode: Exclude<WikiRun["mode"], "validate">;
}): AgentTool[] {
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
      }),
      execute: async (_callId, params) => {
        const p = params as {action:string; purpose:string; page?:string; terms?:string[]; start?:number; offset?:number; limit?:number};
        const reader = process.env.TWH_BUNDLED_ENGINE ? executableTool("knowledge-engine/skills/common/retrieval/scripts/evidence_reader.py", options.cwd) : bound.reader;
        const args = [reader,"--file",bound.file,"--knowledge-base",bound.knowledgeBaseId,"--hash",bound.inputHash,"--action",p.action,"--purpose",p.purpose];
        if (p.page !== undefined) args.push("--page",p.page);
        for (const field of ["start","offset","limit"] as const) if (p[field] !== undefined) args.push(`--${field}`,String(p[field]));
        if (p.terms?.length) args.push("--terms",...p.terms);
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
      description: "需要用已有知识回答时，先把用户的问题改写成 1–3 个具体的实体、别名或短语，再传入 queries。不要直接传入整句用户原话。返回少量候选页面和命中片段；片段只用于定位，回答重要结论前用 read_file 核对原文。闲聊不要调用。",
      parameters: Type.Object({ queries: Type.Array(Type.String({ minLength: 1, maxLength: 100 }), { minItems: 1, maxItems: 3 }) }),
      execute: async (_callId: string, params: unknown) => {
        const { queries } = params as { queries: string[] };
        const hits = searchWiki(options.knowledgeIndex!, queries);
        return textResult(JSON.stringify(hits), { count: hits.length, queries });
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
  if (!options.strictReadOnly && options.mode !== "read") {
    tools.push({
      name: "edit_file",
      label: "局部修改知识文件",
      description: "修改已有文件的一小部分。edits 里每项的 oldText 必须与文件中某段文字完全一致（含空白和标点）并且只出现一次，它会被替换成 newText；多项按顺序一次写入，全部命中才生效。适合改一行、插入一段。path 需先 read_file 读取（可只读片段），并填入返回的 sha256。",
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
      description: "把 content 追加到一个 Wiki/来源目录中文本的末尾，不改动已有内容；文件不存在时新建。给构建日志加条目用它。已有文件需先 read_file（可只读结尾），并填入返回的 sha256。",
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
      description: "创建新文件，或整体替换一个 Wiki/来源目录中的文本文件。整体替换已有文件前，必须在本次任务中完整读取过它（未省略，或已分段读全），并提供最近 read_file 返回的 sha256，填入 expectedSha256；只改局部请用 edit_file 或 append_file。不能修改 AGENTS.md、Skills、Tools 或产品代码。",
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

function takeLines(lines: string[], maxChars: number): { lines: string[]; cut: boolean } {
  const taken: string[] = [];
  let chars = 0;
  for (const line of lines) {
    if (taken.length && chars + line.length + 1 > maxChars) break;
    taken.push(line);
    chars += line.length + 1;
  }
  return { lines: taken, cut: taken.length < lines.length };
}

function takeLastLines(lines: string[], maxChars: number): { lines: string[]; cut: boolean } {
  const taken: string[] = [];
  let chars = 0;
  for (const line of [...lines].reverse()) {
    if (taken.length && chars + line.length + 1 > maxChars) break;
    taken.push(line);
    chars += line.length + 1;
  }
  return { lines: taken.reverse(), cut: taken.length < lines.length };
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
    const note = last < totalLines ? `\n\n[已显示第 ${start}–${last} 行，文件共 ${totalLines} 行${part.cut ? `；从 offset=${last + 1} 继续` : ""}]` : "";
    return { content: part.lines.join("\n") + note, ranges: part.cut ? [] : [[start, last]], meta };
  }
  if (content.length <= maxFullReadChars) return { content, ranges: [[1, totalLines]], meta: {} };
  const head = takeLines(lines.slice(0, excerptHeadLines), excerptPartChars);
  const tail = takeLastLines(lines.slice(-excerptTailLines), excerptPartChars);
  const tailStart = lines.length - tail.lines.length + 1;
  if (tailStart <= head.lines.length) return { content, ranges: [[1, totalLines]], meta: {} };
  const cutNote = head.cut || tail.cut ? "；过长的行已截短" : "";
  const skipped: ReadRange[] = [];
  if (!head.cut) skipped.push([1, head.lines.length]);
  if (!tail.cut) skipped.push([tailStart, totalLines]);
  return {
    content: `${head.lines.join("\n")}\n\n……（第 ${head.lines.length + 1}–${tailStart - 1} 行未显示：文件共 ${totalLines} 行、${content.length} 字符；用 offset 和 limit 分段读取${cutNote}）……\n\n${tail.lines.join("\n")}`,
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

class WorkspaceAccess {
  private readonly root: string;
  private readonly readableDirs: string[];
  private readonly readableFiles: string[];
  private readonly writableDirs: string[];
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
    const reference = await readFile(target, "utf8");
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
      edits.forEach((edit, index) => {
        const found = countOccurrences(next, edit.oldText);
        if (found === 0) throw new Error(`第 ${index + 1} 处修改没有找到 oldText；请照抄文件原文，注意空白与标点`);
        if (found > 1) throw new Error(`第 ${index + 1} 处修改的 oldText 出现了 ${found} 次；请多带一些上下文让它唯一`);
        next = next.replace(edit.oldText, () => edit.newText);
      });
      return next;
    });
  }

  async append(relativePath: string, content: string, expectedSha256?: string): Promise<Mutation> {
    return this.mutate(relativePath, expectedSha256, (current) => (current && !current.endsWith("\n") ? `${current}\n` : current) + content);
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
    const resolved = await realpath(target);
    if (!this.readableDirs.some((root) => inside(resolved, root)) && !this.readableFiles.includes(resolved)) throw new Error("读取路径不在允许范围内");
    return resolved;
  }

  private resolveLexical(relativePath: string): string {
    if (path.isAbsolute(relativePath)) {
      if (!(this.config.sourceConnections || []).some(item => inside(relativePath, item.path))) throw new Error("文件路径必须相对内容根或位于已打开目录");
      return relativePath;
    }
    const base = contentBase(this.root, this.config);
    const target = path.resolve(base, relativePath);
    if (!inside(target, base)) throw new Error("文件路径超出内容根");
    return target;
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
