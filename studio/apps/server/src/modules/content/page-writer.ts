import { moveSource } from "./source-mover.js";
import { ContentRequestError } from "./content-error.js";
import { sourceDestination, sourceFile, assertSourcePath } from "./source-access.js";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pageIdForPath, contentBase, resolveContentPath } from "@the-way-here/wiki-core";
import type { WikiPage } from "@the-way-here/shared";
import { isPathInside, markdownFileName, normalizeSourceFolder } from "../../path-policy.js";
import type { ContentWorkspace } from "./content-workspace.js";

export { ContentRequestError } from "./content-error.js";

export class PageWriter {
  constructor(
    private readonly knowledge: ContentWorkspace,
    private readonly onSourceRenamed?: (previousPath: string, storedPath: string) => Promise<void>,
  ) {}

  async createSourceFolder(folderValue: unknown): Promise<{ path: string }> {
    if (typeof folderValue !== "string" || !folderValue.trim()) throw new ContentRequestError(400, "请输入文件夹名称");
    let folder: string;
    try { folder = normalizeSourceFolder(folderValue); }
    catch { throw new ContentRequestError(400, "文件夹名称无效"); }
    if (!folder || folder.split(/[\\/]/).some((part) => part.startsWith(".") || part.endsWith(".assert"))) throw new ContentRequestError(400, "请使用普通文件夹名称");
    const destination = await sourceDestination(this.knowledge.vaultRoot, this.knowledge.index.config, folder);
    const sourceRoot = destination.root;
    const target = destination.target;
    if (!isPathInside(sourceRoot, target)) throw new ContentRequestError(403, "文件夹超出生活记录目录");
    try {
      const [root, parent] = await Promise.all([realpath(sourceRoot), realpath(path.dirname(target))]);
      if (parent !== root && !isPathInside(root, parent)) throw new ContentRequestError(403, "文件夹超出生活记录目录");
      await mkdir(target);
    } catch (error: any) {
      if (error?.code === "EEXIST") throw new ContentRequestError(409, "同名文件夹已经存在");
      if (error?.code === "ENOENT") throw new ContentRequestError(404, "上级文件夹不存在，请刷新后重试");
      throw error;
    }
    this.knowledge.events.broadcast("index", { at: new Date().toISOString(), folder });
    return { path: folder.split(path.sep).join("/") };
  }

  async folderAction(input: { folder?: unknown; action?: unknown; name?: unknown; modifiedAt?: unknown }): Promise<{ path: string }> {
    if (typeof input.folder !== "string" || !input.folder || !["rename", "trash", "reveal"].includes(String(input.action))) throw new ContentRequestError(400, "文件夹操作无效");
    const destination = await sourceDestination(this.knowledge.vaultRoot, this.knowledge.index.config, input.folder);
    const { root, target } = destination;
    const info = await lstat(target);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new ContentRequestError(403, "请选择真实文件夹");
    if (input.action !== "reveal" && (!isPathInside(root, target) || target === root)) throw new ContentRequestError(403, "根文件夹只能从列表移除");
    if (input.action !== "reveal" && (typeof input.modifiedAt !== "string" || input.modifiedAt !== info.mtime.toISOString())) throw new ContentRequestError(409, "文件夹内容已经变化，请刷新后重试");
    let nextFolder = input.folder;
    if (input.action === "rename") {
      if (typeof input.name !== "string" || !input.name.trim() || /[\\/]/.test(input.name) || input.name.startsWith(".") || input.name.endsWith(".assert")) throw new ContentRequestError(400, "请输入普通文件夹名称");
      const next = path.join(path.dirname(target), input.name.trim());
      await assertSourcePath(root, next);
      if (next === target) return { path: input.folder };
      try { await lstat(next); throw new ContentRequestError(409, "同名文件夹已经存在"); } catch (error: any) { if (error.code !== "ENOENT") throw error; }
      nextFolder = input.folder.split("/").slice(0, -1).concat(input.name.trim()).join("/");
      const records = destination.connection ? [] : this.knowledge.index.list({ sources: true }).filter(page => page.relativePath.startsWith(`${this.knowledge.index.config.paths.sources}/${input.folder}/`));
      await rename(target, next);
      try { for (const page of records) await this.onSourceRenamed?.(page.relativePath, page.relativePath.replace(`${this.knowledge.index.config.paths.sources}/${input.folder}/`, `${this.knowledge.index.config.paths.sources}/${nextFolder}/`)); }
      catch (error) { await rename(next, target); for (const page of records) await this.onSourceRenamed?.(page.relativePath.replace(`${this.knowledge.index.config.paths.sources}/${input.folder}/`, `${this.knowledge.index.config.paths.sources}/${nextFolder}/`), page.relativePath); throw error; }
    } else {
      if (process.platform !== "darwin") throw new ContentRequestError(503, "此操作需要 macOS Finder");
      const child = input.action === "trash"
        ? spawn("/usr/bin/osascript", ["-e", 'on run argv\ntell application "Finder" to delete (POSIX file (item 1 of argv) as alias)\nend run', target], { stdio: "ignore" })
        : spawn("/usr/bin/open", ["-R", target], { stdio: "ignore" });
      await new Promise<void>((resolve, reject) => { child.once("error", reject); child.once("exit", code => code === 0 ? resolve() : reject(new ContentRequestError(503, "Finder 操作未完成，请重试"))); });
    }
    if (input.action !== "reveal") { await this.refresh(); this.knowledge.events.broadcast("index", { folder: nextFolder }); }
    return { path: nextFolder };
  }

  async createSource(titleValue: string | undefined, folderValue: string | undefined, initialMarkdown = ""): Promise<WikiPage | undefined> {
    if (typeof titleValue !== "string" || !titleValue.trim()) throw new ContentRequestError(400, "请输入文件名后再创建");
    const destination = await sourceDestination(this.knowledge.vaultRoot, this.knowledge.index.config, folderValue || "");
    const sourceRoot = destination.root;
    let target: string;
    try { target = path.join(destination.target, markdownFileName(titleValue)); }
    catch (error: any) { throw new ContentRequestError(400, error.message); }
    await assertSourcePath(sourceRoot, target);
    await mkdir(path.dirname(target), { recursive: true });
    try {
      await writeFile(target, initialMarkdown, { encoding: "utf8", flag: "wx" });
    } catch (error: any) {
      if (error?.code === "EEXIST") throw new ContentRequestError(409, "同名文件已经存在，请修改文件名后重试");
      throw error;
    }
    await this.refresh();
    const id = pageIdForPath(path.relative(contentBase(this.knowledge.vaultRoot, this.knowledge.index.config), target), this.knowledge.index.config);
    const page = destination.connection ? this.knowledge.index.list({ sources: true }).map(item => this.knowledge.index.get(item.id)!).find(item => item.externalSource?.originalPath === target) : this.knowledge.index.get(id);
    this.knowledge.events.broadcast("index", { at: this.knowledge.index.lastIndexedAt, path: page?.relativePath });
    return page;
  }

  async move(input: { pageId?: unknown; folder?: unknown; expectedModifiedAt?: unknown }): Promise<WikiPage> {
    return moveSource(this.knowledge, input, this.onSourceRenamed);
  }

  async rename(pageId: unknown, fileName: unknown, expectedModifiedAt?: unknown): Promise<WikiPage> {
    const page = this.page(pageId, "页面不存在，请刷新后重试");
    if (typeof fileName !== "string" || !fileName.trim()) throw new ContentRequestError(400, "请输入文件名后再保存");
    const absolutePath = page.externalSource ? await sourceFile(this.knowledge.vaultRoot, this.knowledge.index.config, page) : this.editablePath(page.relativePath, "路径超出可编辑目录，请检查知识库配置");
    await this.assertCurrent(absolutePath, expectedModifiedAt);
    let target: string;
    try {
      const name = markdownFileName(fileName);
      target = path.resolve(path.dirname(absolutePath), /\.txt$/i.test(absolutePath) ? name.replace(/\.md$/i, ".txt") : name);
    } catch (error: any) {
      throw new ContentRequestError(400, error.message);
    }
    if (page.externalSource) await assertSourcePath(this.knowledge.index.config.sourceConnections!.find(item => item.id === page.externalSource!.connectionId)!.path, target);
    else this.assertEditable(target, "新文件名超出可编辑目录，请换一个名称");
    if (target === absolutePath) return page;
    try {
      await stat(target);
      throw new ContentRequestError(409, "同名文件已经存在，请换一个名称");
    } catch (error: any) {
      if (error instanceof ContentRequestError) throw error;
      if (error?.code !== "ENOENT") throw error;
    }
    await rename(absolutePath, target);
    try {
      if (page.isSource && !page.externalSource) await this.onSourceRenamed?.(page.relativePath, path.relative(contentBase(this.knowledge.vaultRoot, this.knowledge.index.config), target).split(path.sep).join("/"));
    } catch (error) {
      await rename(target, absolutePath);
      throw error;
    }
    await this.refresh();
    const id = pageIdForPath(path.relative(contentBase(this.knowledge.vaultRoot, this.knowledge.index.config), target), this.knowledge.index.config);
    const updated = page.externalSource ? this.knowledge.index.get(page.id) : this.knowledge.index.get(id);
    if (!updated) throw new Error("重命名后无法重新读取页面");
    this.knowledge.events.broadcast("index", { at: this.knowledge.index.lastIndexedAt, path: updated.relativePath, previousPath: page.relativePath });
    return updated;
  }

  async deleteSource(pageId: unknown, expectedModifiedAt?: unknown): Promise<{ ok: true; pageId: string }> {
    const page = this.page(pageId, "生活记录不存在，请刷新后重试");
    if (!page.isSource) throw new ContentRequestError(404, "生活记录不存在，请刷新后重试");
    const sourceRoot = resolveContentPath(this.knowledge.vaultRoot, this.knowledge.index.config, this.knowledge.index.config.paths.sources);
    const absolutePath = await sourceFile(this.knowledge.vaultRoot, this.knowledge.index.config, page);
    if (!page.externalSource && !isPathInside(sourceRoot, absolutePath)) throw new ContentRequestError(403, "只能删除生活记录中的文件");
    await this.assertCurrent(absolutePath, expectedModifiedAt);
    await rm(absolutePath);
    await this.refresh();
    this.knowledge.events.broadcast("index", { at: this.knowledge.index.lastIndexedAt, deletedPath: page.relativePath });
    return { ok: true, pageId: page.id };
  }

  async deleteWikiPage(pageId: unknown, expectedModifiedAt: unknown): Promise<{ ok: true; pageId: string }> {
    if (typeof pageId !== "string" || !pageId.trim() || typeof expectedModifiedAt !== "string" || !Number.isFinite(Date.parse(expectedModifiedAt))) throw new ContentRequestError(400, "缺少有效的文件标识或修改时间，请刷新后重试");
    const page = this.knowledge.index.get(pageId);
    if (!page || page.isSource) throw new ContentRequestError(404, "Wiki 文件不存在，请刷新后重试");
    const wikiRoot = resolveContentPath(this.knowledge.vaultRoot, this.knowledge.index.config, this.knowledge.index.config.paths.wiki);
    const absolutePath = resolveContentPath(this.knowledge.vaultRoot, this.knowledge.index.config, page.relativePath);
    if (page.externalSource || !isPathInside(wikiRoot, absolutePath)) throw new ContentRequestError(403, "只能删除当前知识库中的 Wiki 文件");
    const [root, resolved, info] = await Promise.all([realpath(wikiRoot), realpath(absolutePath), lstat(absolutePath)]);
    if (!isPathInside(root, resolved) || !info.isFile() || info.isSymbolicLink()) throw new ContentRequestError(403, "所选文件不在可删除的 Wiki 目录中");
    await this.assertCurrent(absolutePath, expectedModifiedAt);
    await rm(absolutePath);
    await this.refresh();
    this.knowledge.events.broadcast("index", { at: this.knowledge.index.lastIndexedAt, deletedPath: page.relativePath });
    return { ok: true, pageId };
  }

  async deleteSourceFolder(folderValue: string | undefined, expectedFileCount?: unknown): Promise<{ ok: true; folder: string }> {
    let folder: string;
    try {
      folder = normalizeSourceFolder(folderValue || "");
    } catch (error: any) {
      throw new ContentRequestError(400, error.message);
    }
    if (!folder) throw new ContentRequestError(400, "生活记录根目录不能删除");
    if (folder.split(path.sep).some((part) => part.startsWith("."))) throw new ContentRequestError(403, "系统目录不能删除");
    const destination = await sourceDestination(this.knowledge.vaultRoot, this.knowledge.index.config, folder);
    const sourceRoot = destination.root;
    const target = destination.target;
    if (!isPathInside(sourceRoot, target)) throw new ContentRequestError(403, "文件夹超出生活记录目录");
    if (expectedFileCount !== undefined && (!Number.isInteger(expectedFileCount) || Number(expectedFileCount) < 0)) throw new ContentRequestError(400, "文件夹记录数量无效");
    const relativeFolder = `${this.knowledge.index.config.paths.sources}/${folder}`;
    const currentFileCount = this.knowledge.index.list({ sources: true }).filter((page) => (destination.connection ? page.externalSource?.status === "available" && page.externalSource.originalPath.startsWith(`${target}${path.sep}`) : page.relativePath.startsWith(`${relativeFolder}/`))).length;
    if (expectedFileCount !== undefined && currentFileCount !== expectedFileCount) throw new ContentRequestError(409, "文件夹内容已经变化，请刷新后重新确认");
    try {
      const info = await lstat(target);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new ContentRequestError(409, "所选路径不是可删除的文件夹");
    } catch (error: any) {
      if (error instanceof ContentRequestError) throw error;
      if (error?.code === "ENOENT") throw new ContentRequestError(404, "文件夹不存在，请刷新后重试");
      throw error;
    }
    await rm(target, { recursive: true });
    await this.refresh();
    const normalizedFolder = folder.split(path.sep).join("/");
    this.knowledge.events.broadcast("index", { at: this.knowledge.index.lastIndexedAt, deletedFolder: normalizedFolder });
    return { ok: true, folder: normalizedFolder };
  }

  async save(pageId: string, markdown: string | undefined, expectedModifiedAt?: string): Promise<{ ok: true; modifiedAt?: string; sha256: string }> {
    const page = this.knowledge.index.get(pageId);
    if (!page) throw new ContentRequestError(404, "页面不存在");
    if (typeof markdown !== "string") throw new ContentRequestError(400, "缺少 Markdown 内容");
    const absolutePath = page.externalSource ? await sourceFile(this.knowledge.vaultRoot, this.knowledge.index.config, page) : this.editablePath(page.relativePath, "路径超出可编辑目录");
    await this.assertCurrent(absolutePath, expectedModifiedAt);
    const temporary = `${absolutePath}.${randomUUID()}.tmp`;
    await writeFile(temporary, markdown, "utf8");
    await rename(temporary, absolutePath);
    await this.refresh();
    const updated = this.knowledge.index.get(page.id);
    this.knowledge.events.broadcast("index", { at: this.knowledge.index.lastIndexedAt, path: page.relativePath });
    return { ok: true, modifiedAt: updated?.modifiedAt, sha256: createHash("sha256").update(markdown).digest("hex") };
  }

  async openInEditor(pageId: unknown, reveal = false): Promise<{ ok: true }> {
    const page = this.page(pageId, "页面不存在");
    const absolutePath = page.externalSource?.status === "available" ? page.externalSource.originalPath : resolveContentPath(this.knowledge.vaultRoot, this.knowledge.index.config, page.relativePath);
    if (page.externalSource?.status === "unavailable") throw new ContentRequestError(404, "原始来源不可用，请检查目录连接");
    const configuredEditor = reveal ? undefined : process.env.THE_WAY_HERE_EDITOR?.trim();
    const editor = configuredEditor || (process.platform === "darwin" ? "/usr/bin/open" : process.platform === "win32" ? "cmd" : "xdg-open");
    const args = configuredEditor
      ? (["code", "cursor"].includes(configuredEditor) ? ["--goto", absolutePath] : [absolutePath])
      : process.platform === "win32" ? ["/c", "start", "", absolutePath] : reveal && process.platform === "darwin" ? ["-R", absolutePath] : [absolutePath];
    const child = spawn(editor, args, { detached: true, stdio: "ignore" });
    const launched = await new Promise<boolean>((resolve) => {
      child.once("spawn", () => resolve(true));
      child.once("error", () => resolve(false));
    });
    if (!launched) throw new ContentRequestError(503, "未找到可用编辑器，请设置 THE_WAY_HERE_EDITOR");
    child.unref();
    return { ok: true };
  }

  private async refresh(): Promise<void> {
    await this.knowledge.refreshSources?.(this.knowledge.index.config.knowledgeBaseId);
    await this.knowledge.index.rebuild();
  }

  private allowedRoots(): string[] {
    return [this.knowledge.index.config.paths.wiki, this.knowledge.index.config.paths.sources].map((entry) => resolveContentPath(this.knowledge.vaultRoot, this.knowledge.index.config, entry));
  }

  private assertEditable(absolutePath: string, message: string): void {
    if (!this.allowedRoots().some((root) => isPathInside(root, absolutePath))) throw new ContentRequestError(403, message);
  }

  private editablePath(relativePath: string, message: string): string {
    const absolutePath = resolveContentPath(this.knowledge.vaultRoot, this.knowledge.index.config, relativePath);
    this.assertEditable(absolutePath, message);
    return absolutePath;
  }

  // 不带修改时间就不查（界面里新建后立刻改名会这样）；带了就得是有效时间，0、false 这类值不能让过期检查悄悄消失。
  private async assertCurrent(absolutePath: string, expectedModifiedAt?: unknown): Promise<void> {
    if (expectedModifiedAt !== undefined && (typeof expectedModifiedAt !== "string" || !Number.isFinite(Date.parse(expectedModifiedAt)))) throw new ContentRequestError(400, "缺少有效的修改时间，请刷新后重试");
    const currentStat = await stat(absolutePath);
    if (expectedModifiedAt && currentStat.mtime.toISOString() !== expectedModifiedAt) throw new ContentRequestError(409, "文件已被其他程序修改，请刷新后重试");
  }

  private page(pageId: unknown, missing: string): WikiPage {
    if (typeof pageId !== "string" || !pageId.trim()) throw new ContentRequestError(400, "缺少有效的文件标识，请刷新后重试");
    const page = this.knowledge.index.get(pageId);
    if (!page) throw new ContentRequestError(404, missing);
    return page;
  }
}
