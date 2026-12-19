import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { VaultConfig } from "@the-way-here/shared";
import { WikiIndex } from "@the-way-here/wiki-core";
import { createPiTools } from "./pi-tools.js";

const temporaryRoots: string[] = [];

const config: VaultConfig = {
  version: 3,
  name: "Anonymous Demo",
  knowledgeBaseId: "demo",
  knowledgeBases: [{ id: "demo", name: "Anonymous Demo" }],
  adapter: "personal-growth",
  paths: {
    wiki: "vault/demo/wiki",
    sources: "vault/demo/sources",
    skills: "knowledge-engine/skills",
    tools: "knowledge-engine/tools",
    agentInstructions: "AGENTS.md",
  },
  views: {},
  agents: {
    defaultRuntime: "auto",
    runtimes: {
      codex: { enabled: true, command: "codex", transport: "stdio" },
      pi: { enabled: true, providers: [] },
    },
  },
  validation: { commands: [] },
};

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function workspaceFixture(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "the-way-here-pi-tools-"));
  temporaryRoots.push(root);
  await Promise.all([
    mkdir(path.join(root, config.paths.wiki), { recursive: true }),
    mkdir(path.join(root, config.paths.sources), { recursive: true }),
    mkdir(path.join(root, config.paths.skills), { recursive: true }),
    mkdir(path.join(root, config.paths.tools), { recursive: true }),
  ]);
  await writeFile(path.join(root, config.paths.agentInstructions), "# Anonymous instructions\n", "utf8");
  await writeFile(path.join(root, config.paths.wiki, "overview.md"), "# Anonymous Demo\n\n可追溯的演示知识。\n", "utf8");
  return root;
}

function shown(result: { content: Array<{ type: string; text?: string }> }): string {
  return result.content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
}

type ToolExecution = (callId: string, params: object) => Promise<{ content: Array<{ type: string; text?: string }>; details: unknown }>;

function pick(tools: { name: string }[], name: string): { execute: ToolExecution } {
  const tool = tools.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`missing tool: ${name}`);
  return tool as unknown as { execute: ToolExecution };
}

describe("Pi workspace tools", () => {
  it("lets the agent search the bound index with rewritten phrases before reading a page", async () => {
    const root = await workspaceFixture();
    await writeFile(path.join(root, "the-way-here.config.yaml"), `version: 3\ndefaultKnowledgeBase: demo\nknowledgeBases:\n  demo:\n    paths:\n      wiki: vault/demo/wiki\n      sources: vault/demo/sources\n`, "utf8");
    await writeFile(path.join(root, config.paths.wiki, "overview.md"), "# Anonymous Demo\n\n## 出行\n在海边散步之后重新考虑了旅行安排。\n", "utf8");
    const index = new WikiIndex(root, "demo");
    await index.rebuild();
    const tools = createPiTools({ cwd: root, config, mode: "read", knowledgeIndex: index });
    const search = tools.find((tool) => tool.name === "search_wiki")!;
    const result = await search.execute("search", { queries: ["海边散步", "旅行安排"] } as any);
    const hits = JSON.parse(result.content.filter((part) => part.type === "text").map((part) => part.text).join("\n"));
    expect(hits[0]).toMatchObject({ path: "vault/demo/wiki/overview.md", matchedQueries: ["海边散步", "旅行安排"] });
    expect(hits[0].snippets[0]).toContain("海边散步");
    expect(tools.map((tool) => tool.name)).not.toContain("write_file");
  });

  it("keeps excluded pages and their snippets out of the search", async () => {
    const root = await workspaceFixture();
    await writeFile(path.join(root, "the-way-here.config.yaml"), `version: 3\ndefaultKnowledgeBase: demo\nknowledgeBases:\n  demo:\n    paths:\n      wiki: vault/demo/wiki\n      sources: vault/demo/sources\n`, "utf8");
    await Promise.all([
      mkdir(path.join(root, config.paths.wiki, "12 近况对话"), { recursive: true }),
      mkdir(path.join(root, config.paths.wiki, "04 反复循环"), { recursive: true }),
    ]);
    await Promise.all([
      writeFile(path.join(root, config.paths.wiki, "12 近况对话", "2026-01-01 旧信.md"), "# 旧信\n\n海边散步之后想起了旅行安排。\n", "utf8"),
      writeFile(path.join(root, config.paths.wiki, "04 反复循环", "循环.md"), "# 循环\n\n海边散步与旅行安排。\n", "utf8"),
    ]);
    const index = new WikiIndex(root, "demo");
    await index.rebuild();
    const search = pick(createPiTools({ cwd: root, config, mode: "read", knowledgeIndex: index }), "search_wiki");
    const paths = async (params: object) => {
      const result = await search.execute("search", params);
      return (JSON.parse(shown(result)) as Array<{ path: string }>).map((hit) => hit.path).sort();
    };
    expect(await paths({ queries: ["海边散步"] })).toHaveLength(2);
    expect(await paths({ queries: ["海边散步"], exclude: ["12 近况对话"] })).toEqual([path.join("vault/demo/wiki/04 反复循环", "循环.md")]);
  });

  it("keeps read runs read-only and exposes only scoped knowledge files", async () => {
    const root = await workspaceFixture();
    const tools = createPiTools({ cwd: root, config, mode: "read" }, false);
    expect(tools.map((tool) => tool.name)).toEqual(["list_files", "search_text", "read_file"]);
    const list = tools.find((tool) => tool.name === "list_files")!;
    const result = await list.execute("list", {} as any);
    expect(result.content[0]).toMatchObject({ type: "text", text: expect.stringContaining("vault/demo/wiki/overview.md") });
  });

  it("requires optimistic concurrency when replacing an existing knowledge file", async () => {
    const root = await workspaceFixture();
    const tools = createPiTools({ cwd: root, config, mode: "write" });
    const reader = tools.find((tool) => tool.name === "read_file")!;
    const writer = tools.find((tool) => tool.name === "write_file")!;
    const read = await reader.execute("read", { path: "vault/demo/wiki/overview.md" } as any);
    const visible = JSON.parse(read.content.filter((part) => part.type === "text").map((part) => part.text).join("\n"));
    const sha256 = visible.sha256;
    expect(visible.path).toBe("vault/demo/wiki/overview.md");
    expect(visible.content).toContain("可追溯的演示知识");
    expect(sha256).toMatch(/^[a-f0-9]{64}$/);
    await expect(writer.execute("write-without-version", { path: "vault/demo/wiki/overview.md", content: "changed" } as any)).rejects.toThrow("expectedSha256");
    await writer.execute("write", { path: "vault/demo/wiki/overview.md", content: "# Updated\n", expectedSha256: sha256 } as any);
    await expect(readFile(path.join(root, config.paths.wiki, "overview.md"), "utf8")).resolves.toBe("# Updated\n");
    await expect(writer.execute("stale", { path: visible.path, content: "stale overwrite", expectedSha256: sha256 } as any)).rejects.toThrow("文件已被其他操作修改");
  });

  it("shows a long file as head and tail excerpts and reads any line range on request", async () => {
    const root = await workspaceFixture();
    await writeFile(path.join(root, config.paths.wiki, "long.md"), `${Array.from({ length: 400 }, (_, index) => `第 ${index + 1} 行：${"内容".repeat(40)}`).join("\n")}\n`, "utf8");
    const reader = pick(createPiTools({ cwd: root, config, mode: "read" }), "read_file");
    const excerpt = JSON.parse(shown(await reader.execute("excerpt", { path: "vault/demo/wiki/long.md" })));
    expect(excerpt).toMatchObject({ path: "vault/demo/wiki/long.md", totalLines: 400, excerpt: true });
    expect(excerpt.content).toContain("第 1 行：");
    expect(excerpt.content).toContain("第 400 行：");
    expect(excerpt.content).not.toContain("第 41 行：");
    expect(excerpt.content).toContain("第 41–340 行未显示");
    expect(excerpt.content.length).toBeLessThan(13_000);
    const tail = JSON.parse(shown(await reader.execute("tail", { path: "vault/demo/wiki/long.md", offset: 390, limit: 20 })));
    expect(tail).toMatchObject({ sha256: excerpt.sha256, offset: 390, lines: 11 });
    expect(tail.content.startsWith("第 390 行：")).toBe(true);
    expect(tail.content).not.toContain("已显示");
    expect(tail.content.endsWith(`${"内容".repeat(40)}`)).toBe(true);
    expect(tail.content).toContain("第 400 行：");
    const window = JSON.parse(shown(await reader.execute("window", { path: "vault/demo/wiki/long.md", offset: 100, limit: 5 })));
    expect(window.content).toContain("文件共 400 行");
    await expect(reader.execute("beyond", { path: "vault/demo/wiki/long.md", offset: 401 })).rejects.toThrow("超出文件范围");
  });

  it("changes a file in place with unique replacements and appends without rewriting it", async () => {
    const root = await workspaceFixture();
    const tools = createPiTools({ cwd: root, config, mode: "write" }, false);
    expect(tools.map((tool) => tool.name)).toEqual(["list_files", "search_text", "read_file", "edit_file", "append_file", "write_file"]);
    const reader = pick(tools, "read_file");
    const editor = pick(tools, "edit_file");
    const appender = pick(tools, "append_file");
    const overview = path.join(root, config.paths.wiki, "overview.md");
    const read = JSON.parse(shown(await reader.execute("read", { path: "vault/demo/wiki/overview.md" })));
    const replace = (callId: string, expectedSha256: string, edits: unknown) => editor.execute(callId, { path: read.path, expectedSha256, edits });
    await expect(replace("missing", read.sha256, [{ oldText: "不存在的原文", newText: "x" }])).rejects.toThrow("没有找到 oldText");
    await writeFile(path.join(root, config.paths.wiki, "dup.md"), "重复\n重复\n", "utf8");
    const duplicate = JSON.parse(shown(await reader.execute("dup", { path: "vault/demo/wiki/dup.md" })));
    await expect(editor.execute("ambiguous", { path: duplicate.path, expectedSha256: duplicate.sha256, edits: [{ oldText: "重复", newText: "x" }] })).rejects.toThrow("出现了 2 次");
    expect(await readFile(overview, "utf8")).toBe("# Anonymous Demo\n\n可追溯的演示知识。\n");
    const edited = shown(await replace("edit", read.sha256, [{ oldText: "可追溯的演示知识。", newText: "可追溯的演示知识。\n\n## 进展" }, { oldText: "## 进展", newText: "## 进展\n已更新。" }]));
    expect(edited).toContain("2 处替换");
    const next = edited.split("新的 sha256：")[1]!.trim();
    expect(next).toMatch(/^[a-f0-9]{64}$/);
    await expect(replace("stale", read.sha256, [{ oldText: "已更新。", newText: "x" }])).rejects.toThrow("文件已被其他操作修改");
    await appender.execute("append", { path: read.path, expectedSha256: next, content: "\n## 日志\n\n- 一条记录\n" });
    expect(await readFile(overview, "utf8")).toBe("# Anonymous Demo\n\n可追溯的演示知识。\n\n## 进展\n已更新。\n\n## 日志\n\n- 一条记录\n");
    await appender.execute("create", { path: "vault/demo/wiki/fresh.md", content: "# 新文件\n" });
    expect(await readFile(path.join(root, config.paths.wiki, "fresh.md"), "utf8")).toBe("# 新文件\n");
    await expect(editor.execute("absent", { path: "vault/demo/wiki/absent.md", expectedSha256: next, edits: [{ oldText: "x", newText: "y" }] })).rejects.toThrow("文件不存在");
    await expect(appender.execute("no-version", { path: read.path, content: "more" })).rejects.toThrow("expectedSha256");
  });

  it("keeps edit and append tools inside the writable knowledge folders", async () => {
    const root = await workspaceFixture();
    const tools = createPiTools({ cwd: root, config, mode: "write" });
    const editor = pick(tools, "edit_file");
    const appender = pick(tools, "append_file");
    const instructions = JSON.parse(shown(await pick(tools, "read_file").execute("read", { path: "AGENTS.md" })));
    await expect(editor.execute("rules", { path: "AGENTS.md", expectedSha256: instructions.sha256, edits: [{ oldText: "Anonymous", newText: "Changed" }] })).rejects.toThrow("允许目录");
    await expect(appender.execute("rules", { path: "AGENTS.md", expectedSha256: instructions.sha256, content: "more" })).rejects.toThrow("允许目录");
    await expect(appender.execute("traversal", { path: "../outside.md", content: "unsafe" })).rejects.toThrow("超出内容根");
    expect(await readFile(path.join(root, "AGENTS.md"), "utf8")).toBe("# Anonymous instructions\n");
    expect(createPiTools({ cwd: root, config, mode: "read" }).some((tool) => ["edit_file", "append_file"].includes(tool.name))).toBe(false);
  });

  it("refuses to replace a whole file that was only read in part", async () => {
    const root = await workspaceFixture();
    const file = path.join(root, config.paths.wiki, "long.md");
    await writeFile(file, `${Array.from({ length: 400 }, (_, index) => `第 ${index + 1} 行：${"内容".repeat(40)}`).join("\n")}\n`, "utf8");
    const tools = createPiTools({ cwd: root, config, mode: "write" });
    const reader = pick(tools, "read_file");
    const writer = pick(tools, "write_file");
    const editor = pick(tools, "edit_file");
    const target = "vault/demo/wiki/long.md";
    const excerpt = JSON.parse(shown(await reader.execute("excerpt", { path: target })));
    await expect(writer.execute("blind", { path: target, content: "覆盖", expectedSha256: excerpt.sha256 })).rejects.toThrow("完整读取");
    await reader.execute("first", { path: target, offset: 1, limit: 200 });
    await expect(writer.execute("half", { path: target, content: "覆盖", expectedSha256: excerpt.sha256 })).rejects.toThrow("完整读取");
    await reader.execute("second", { path: target, offset: 201, limit: 200 });
    const edited = shown(await editor.execute("edit", { path: target, expectedSha256: excerpt.sha256, edits: [{ oldText: "第 400 行：", newText: "第 400 行（已改）：" }] }));
    const current = edited.split("新的 sha256：")[1]!.trim();
    await expect(writer.execute("after-edit", { path: target, content: "覆盖", expectedSha256: current })).rejects.toThrow("完整读取");
    await reader.execute("again-first", { path: target, offset: 1, limit: 200 });
    await reader.execute("again-second", { path: target, offset: 201, limit: 200 });
    const written = shown(await writer.execute("whole", { path: target, content: "# 重写\n", expectedSha256: current }));
    expect(written).toContain("新的 sha256：");
    expect(await readFile(file, "utf8")).toBe("# 重写\n");
  });

  it("searches for several words on one line, narrows by path and says when it truncates", async () => {
    const root = await workspaceFixture();
    const wiki = path.join(root, config.paths.wiki);
    await mkdir(path.join(wiki, "04 反复循环"), { recursive: true });
    await writeFile(path.join(wiki, "04 反复循环", "循环.md"), "被评价触发\n想证明自己\n被评价触发 想证明自己 忽略目标\n", "utf8");
    await writeFile(path.join(wiki, "overview.md"), "# Anonymous Demo\n\n被评价触发\n", "utf8");
    const search = pick(createPiTools({ cwd: root, config, mode: "read" }), "search_text");
    const both = await search.execute("both", { query: "被评价触发 想证明自己" });
    expect(shown(both)).toBe("vault/demo/wiki/04 反复循环/循环.md（1 处）\n  vault/demo/wiki/04 反复循环/循环.md:3: 被评价触发 想证明自己 忽略目标");
    expect(both.details).toMatchObject({ count: 1, files: 1 });
    const narrow = await search.execute("narrow", { query: "被评价触发", path: "04 反复循环" });
    expect(shown(narrow)).toContain("循环.md（2 处）");
    expect(shown(narrow)).not.toContain("overview.md");
    await writeFile(path.join(wiki, "04 反复循环", "循环.md"), `${Array.from({ length: 40 }, () => "被评价触发").join("\n")}\n`, "utf8");
    const capped = await search.execute("capped", { query: "被评价触发", path: "04 反复循环" });
    expect(shown(capped)).toContain("循环.md（40 处）");
    expect(shown(capped)).toContain("只列出了一部分");
    expect(capped.details).toMatchObject({ count: 40, files: 1 });
    expect(shown(await search.execute("none", { query: 'type: "letter"' }))).toContain("没有找到匹配内容");
  });

  it("lists one directory on request and reports totals instead of silently truncating", async () => {
    const root = await workspaceFixture();
    await Promise.all(Array.from({ length: 505 }, (_, index) => writeFile(path.join(root, config.paths.wiki, `page-${String(index).padStart(3, "0")}.md`), "x", "utf8")));
    const list = pick(createPiTools({ cwd: root, config, mode: "read" }), "list_files");
    const summary = await list.execute("summary", {});
    expect(shown(summary)).toContain("可读取的文件共 507 个");
    expect(shown(summary)).toContain("vault/demo/wiki（506）：（根目录） 506");
    expect(shown(summary)).not.toContain("page-500.md");
    expect(summary.details).toMatchObject({ count: 0, total: 507 });
    const scoped = await list.execute("scoped", { path: "page-50", limit: 3 });
    expect(shown(scoped)).toContain("共 5 个文件，只列出前 3 个");
    const small = await list.execute("small", { path: "overview" });
    expect(shown(small)).toBe("vault/demo/wiki/overview.md");
    expect(small.details).toMatchObject({ count: 1, total: 1 });
  });

  it("rejects traversal and writes outside the selected knowledge base", async () => {
    const root = await workspaceFixture();
    expect(createPiTools({ cwd: root, config, mode: "auto" }).some((tool) => tool.name === "write_file")).toBe(true);
    expect(createPiTools({ cwd: root, config, mode: "auto", strictReadOnly: true }).some((tool) => tool.name === "write_file")).toBe(false);
    const writer = createPiTools({ cwd: root, config, mode: "write" }).find((tool) => tool.name === "write_file")!;
    await expect(writer.execute("traversal", { path: "../outside.md", content: "unsafe" } as any)).rejects.toThrow("超出内容根");
    await expect(writer.execute("product", { path: "apps/server/injected.ts", content: "unsafe" } as any)).rejects.toThrow("允许目录");
  });

  it("refuses binary files and never lets one long line past the read budget", async () => {
    const root = await workspaceFixture();
    const wiki = path.join(root, config.paths.wiki);
    await writeFile(path.join(wiki, "photo.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]));
    await writeFile(path.join(wiki, "broken.txt"), Buffer.from([0x66, 0x6f, 0x6f, 0xc3, 0x28]));
    await writeFile(path.join(wiki, "notes.json"), `{"text":"${"长".repeat(200_000)}"}\n`, "utf8");
    const reader = pick(createPiTools({ cwd: root, config, mode: "read" }), "read_file");
    await expect(reader.execute("photo", { path: "vault/demo/wiki/photo.jpg" })).rejects.toThrow("二进制文件");
    await expect(reader.execute("broken", { path: "vault/demo/wiki/broken.txt" })).rejects.toThrow("二进制文件");
    const excerpt = JSON.parse(shown(await reader.execute("json", { path: "vault/demo/wiki/notes.json" })));
    expect(excerpt.content.length).toBeLessThan(13_000);
    expect(excerpt.content).toContain("过长的行已截短");
    const ranged = JSON.parse(shown(await reader.execute("line", { path: "vault/demo/wiki/notes.json", offset: 1, limit: 5 })));
    expect(ranged).toMatchObject({ truncated: true, longLineTruncated: true, nextOffset: 2 });
    expect(ranged.content.length).toBeLessThan(50_400);
    expect(ranged.content).toContain("过长的行只显示了开头部分");
  });

  it("keeps the narrative of source notes and only lets frontmatter and pipeline sections change", async () => {
    const root = await workspaceFixture();
    const diary = "vault/demo/sources/日记.md";
    const original = "今天散步十分钟。\n心里踏实。\n";
    await writeFile(path.join(root, diary), original, "utf8");
    const tools = createPiTools({ cwd: root, config, mode: "write" });
    const reader = pick(tools, "read_file");
    const editor = pick(tools, "edit_file");
    const appender = pick(tools, "append_file");
    const writer = pick(tools, "write_file");
    const version = (text: string) => text.split("新的 sha256：")[1]!.trim();
    let sha256 = JSON.parse(shown(await reader.execute("read", { path: diary }))).sha256;
    await expect(appender.execute("prose", { path: diary, expectedSha256: sha256, content: "后来又加了一句。\n" })).rejects.toThrow("原始笔记的正文不能改写");
    await expect(editor.execute("body", { path: diary, expectedSha256: sha256, edits: [{ oldText: "散步十分钟", newText: "散步二十分钟" }] })).rejects.toThrow("原始笔记的正文不能改写");
    const annotated = `---\ntags:\n  - "日记"\n---\n\n${original}\n## 关联\n\n- [[wiki/01 主线/散步]]\n`;
    await expect(writer.execute("rewritten", { path: diary, content: annotated.replace("心里踏实", "心里很踏实"), expectedSha256: sha256 })).rejects.toThrow("原始笔记的正文不能改写");
    expect(await readFile(path.join(root, diary), "utf8")).toBe(original);
    sha256 = version(shown(await writer.execute("annotated", { path: diary, content: annotated, expectedSha256: sha256 })));
    const linked = [{ oldText: "## 关联\n\n- [[wiki/01 主线/散步]]", newText: "## 相关日记\n\n- [[日记/昨天]]\n\n## 关联\n\n- [[wiki/01 主线/散步]]\n- [[wiki/04 循环/休息]]" }, { oldText: "  - \"日记\"", newText: "  - \"日记\"\n  - \"类型/日记\"" }];
    sha256 = version(shown(await editor.execute("links", { path: diary, expectedSha256: sha256, edits: linked })));
    await appender.execute("more", { path: diary, expectedSha256: sha256, content: "- [[wiki/11 状态/放松]]\n" });
    expect(await readFile(path.join(root, diary), "utf8")).toBe(`---\ntags:\n  - "日记"\n  - "类型/日记"\n---\n\n${original}\n## 相关日记\n\n- [[日记/昨天]]\n\n## 关联\n\n- [[wiki/01 主线/散步]]\n- [[wiki/04 循环/休息]]\n- [[wiki/11 状态/放松]]\n`);
  });

  it("reads by the absolute path list_files reports for a Skill outside the content base", async () => {
    const root = await workspaceFixture();
    const content = await mkdtemp(path.join(os.tmpdir(), "the-way-here-content-"));
    temporaryRoots.push(content);
    const outside = {
      ...config,
      storage: { contentRoot: content },
      paths: { ...config.paths, wiki: "wiki", sources: "sources" },
    } as VaultConfig;
    const skillPath = path.join(root, config.paths.skills, "build", "SKILL.md");
    await mkdir(path.dirname(skillPath), { recursive: true });
    await mkdir(path.join(content, "wiki"), { recursive: true });
    await mkdir(path.join(content, "sources"), { recursive: true });
    await writeFile(skillPath, "# 构建规则\n", "utf8");
    // list_files reports real paths, so the model hands back a real path even under a symlinked temporary folder.
    const skill = await realpath(skillPath);
    const tools = createPiTools({ cwd: root, config: outside, mode: "write" }, false);
    const listed = shown(await pick(tools, "list_files").execute("list", {}));
    expect(listed).toContain(skill);
    expect(JSON.parse(shown(await pick(tools, "read_file").execute("read", { path: skill }))).content).toBe("# 构建规则\n");
    await expect(pick(tools, "read_file").execute("outside", { path: path.join(os.tmpdir(), "elsewhere.md") })).rejects.toThrow("文件路径必须相对内容根");
    await expect(pick(tools, "read_file").execute("hidden", { path: path.join(await realpath(root), ".git", "config") })).rejects.toThrow("隐藏文件或目录");
    const { sha256 } = JSON.parse(shown(await pick(tools, "read_file").execute("read", { path: skill })));
    await expect(pick(tools, "append_file").execute("write-skill", { path: skill, expectedSha256: sha256, content: "more" })).rejects.toThrow("允许目录");
  });

  it("reads a separate content base by absolute path and the workspace's own files by relative path, and keeps writes on the content base", async () => {
    const root = await workspaceFixture();
    const content = await mkdtemp(path.join(os.tmpdir(), "the-way-here-content-"));
    temporaryRoots.push(content);
    const skill = path.join(root, config.paths.skills, "build", "SKILL.md");
    await Promise.all([
      mkdir(path.join(content, "wiki"), { recursive: true }),
      mkdir(path.join(content, "sources"), { recursive: true }),
      mkdir(path.dirname(skill), { recursive: true }),
    ]);
    await writeFile(path.join(content, "wiki", "page.md"), "内容根里的页面\n", "utf8");
    await writeFile(skill, "# 构建规则\n", "utf8");
    await writeFile(path.join(root, "private.md"), "工作区里的其他文件\n", "utf8");
    const outside = {
      ...config,
      storage: { contentRoot: content },
      paths: { ...config.paths, wiki: "wiki", sources: "sources" },
    } as VaultConfig;
    const tools = createPiTools({ cwd: root, config: outside, mode: "write" }, false);
    const read = (callId: string, file: string) => pick(tools, "read_file").execute(callId, { path: file });
    const contentOf = async (callId: string, file: string) => (JSON.parse(shown(await read(callId, file))) as { content: string }).content;
    const page = path.join(content, "wiki", "page.md");
    // The run prompt spells the content root as configured; list_files reports real paths, also under a symlinked temporary folder.
    expect(await contentOf("configured", page)).toBe("内容根里的页面\n");
    expect(shown(await pick(tools, "list_files").execute("list", {}))).toContain(await realpath(page));
    expect(await contentOf("listed", await realpath(page))).toBe("内容根里的页面\n");
    expect(await contentOf("relative", "wiki/page.md")).toBe("内容根里的页面\n");
    expect(await contentOf("rules", "AGENTS.md")).toBe("# Anonymous instructions\n");
    expect(await contentOf("skill", `${config.paths.skills}/build/SKILL.md`)).toBe("# 构建规则\n");
    await expect(read("outside", path.join(os.tmpdir(), "elsewhere.md"))).rejects.toThrow("文件路径必须相对内容根");
    await expect(read("private", "private.md")).rejects.toThrow("读取路径不在允许范围内");
    await expect(read("hidden", ".git/config")).rejects.toThrow("隐藏文件或目录");
    await expect(pick(tools, "write_file").execute("rules", { path: "AGENTS.md", content: "改写" })).rejects.toThrow("允许目录");
    await expect(pick(tools, "write_file").execute("skill", { path: `${config.paths.skills}/build/SKILL.md`, content: "改写" })).rejects.toThrow("允许目录");
    expect(await readFile(path.join(root, "AGENTS.md"), "utf8")).toBe("# Anonymous instructions\n");
    expect(await readFile(skill, "utf8")).toBe("# 构建规则\n");
  });

  it("points a missed edit at the closest line and reports every miss at once", async () => {
    const root = await workspaceFixture();
    const tools = createPiTools({ cwd: root, config, mode: "write" }, false);
    await writeFile(path.join(root, config.paths.wiki, "page.md"), "---\nend: 2026-12-06\nlocation: []\nsource:\n  - \"日记/2026.12.06 一天\"\n---\n\n# 标题\n\n正文。\n", "utf8");
    const read = JSON.parse(shown(await pick(tools, "read_file").execute("read", { path: "vault/demo/wiki/page.md" })));
    const edits = [
      { oldText: "可追溯的演示知识。", newText: "x" },
      { oldText: "end: 2026-12-05", newText: "end: 2026-12-09" },
    ];
    const failure = await pick(tools, "edit_file").execute("edit", { path: read.path, expectedSha256: read.sha256, edits }).catch((error: Error) => error.message);
    expect(failure).toContain("第 1 处修改没有找到 oldText");
    expect(failure).toContain("第 2 处修改没有找到 oldText");
    expect(failure).toContain('最接近的是第 2 行："end: 2026-12-06"');
    expect(await readFile(path.join(root, config.paths.wiki, "page.md"), "utf8")).toContain("end: 2026-12-06");
  });

  it("shows where a missed edit stops matching the file and still replaces an exact quote", async () => {
    const root = await workspaceFixture();
    const tools = createPiTools({ cwd: root, config, mode: "write" }, false);
    const page = path.join(root, config.paths.wiki, "page.md");
    await writeFile(page, "今天散步十分钟。\n", "utf8");
    const read = JSON.parse(shown(await pick(tools, "read_file").execute("read", { path: "vault/demo/wiki/page.md" })));
    const editor = pick(tools, "edit_file");
    const edit = (callId: string, oldText: string, newText: string) => editor.execute(callId, { path: read.path, expectedSha256: read.sha256, edits: [{ oldText, newText }] });
    const missed = await edit("missed", "今天散步二十分钟。", "今天散步三十分钟。").catch((error: Error) => error.message);
    expect(missed).toContain("从第 5 个字符开始对不上");
    expect(missed).toContain('文件里是 "十分钟。\\n"');
    expect(missed).toContain('oldText 写的是 "二十分钟。"');
    expect(await readFile(page, "utf8")).toBe("今天散步十分钟。\n");
    await edit("exact", "今天散步十分钟。", "今天散步二十分钟。");
    expect(await readFile(page, "utf8")).toBe("今天散步二十分钟。\n");
  });

  it("keeps hidden entries such as .git and .obsidian out of reach", async () => {
    const root = await workspaceFixture();
    const wiki = path.join(root, config.paths.wiki);
    await mkdir(path.join(wiki, ".obsidian"));
    await writeFile(path.join(wiki, ".obsidian", "app.json"), "{}", "utf8");
    await writeFile(path.join(wiki, ".secret.md"), "不应读取", "utf8");
    const tools = createPiTools({ cwd: root, config, mode: "write" });
    await expect(pick(tools, "read_file").execute("config", { path: "vault/demo/wiki/.obsidian/app.json" })).rejects.toThrow("隐藏文件或目录");
    await expect(pick(tools, "read_file").execute("dotfile", { path: "vault/demo/wiki/.secret.md" })).rejects.toThrow("隐藏文件或目录");
    await expect(pick(tools, "write_file").execute("git", { path: "vault/demo/wiki/.git/config", content: "[core]\n" })).rejects.toThrow("隐藏文件或目录");
    expect(shown(await pick(tools, "list_files").execute("list", {}))).not.toContain(".secret.md");
  });

  it("keeps a file ending with a newline when the appended text does not bring one", async () => {
    const root = await workspaceFixture();
    const tools = createPiTools({ cwd: root, config, mode: "write" });
    const appender = pick(tools, "append_file");
    await appender.execute("new", { path: "vault/demo/wiki/fresh.md", content: "# 新文件" });
    expect(await readFile(path.join(root, config.paths.wiki, "fresh.md"), "utf8")).toBe("# 新文件\n");
    await writeFile(path.join(root, config.paths.wiki, "open.md"), "没有结尾换行", "utf8");
    const { sha256 } = JSON.parse(shown(await pick(tools, "read_file").execute("read", { path: "vault/demo/wiki/open.md" })));
    await appender.execute("more", { path: "vault/demo/wiki/open.md", expectedSha256: sha256, content: "第二行" });
    expect(await readFile(path.join(root, config.paths.wiki, "open.md"), "utf8")).toBe("没有结尾换行\n第二行");
  });
});

it("offers only a bound frozen-evidence tool during prediction, including scans without profiles", async () => {
  const root = await workspaceFixture();
  const file = path.join(root,"evidence.json");
  const reader = path.resolve(import.meta.dirname,"../../../../../../../knowledge-engine/skills/common/retrieval/scripts/evidence_reader.py");
  await writeFile(file,JSON.stringify({knowledgeBaseId:"demo",inputHash:"frozen",pages:[{pageId:"source",markdown:"这是冻结原文"}],catalogue:[{pageId:"source",title:"来源"}]}));
  const tools = createPiTools({cwd:root,config,mode:"read",knowledgeEvidence:{file,reader,knowledgeBaseId:"demo",inputHash:"frozen"}});
  expect(tools.map(t=>t.name)).toEqual(["read_knowledge_evidence"]);
  const result = await tools[0]!.execute("read",{action:"read",purpose:"核实原文",page:"source"} as any);
  expect(result.content[0]).toMatchObject({text:expect.stringContaining("这是冻结原文")});
  const overview = await tools[0]!.execute("overview",{action:"overview",purpose:"浏览目录"} as any);
  expect((overview.details as any).result.catalogue[0].pageId).toBe("source");
  await expect(tools[0]!.execute("foreign",{action:"read",purpose:"核实原文",page:"foreign"} as any)).rejects.toThrow();
});
