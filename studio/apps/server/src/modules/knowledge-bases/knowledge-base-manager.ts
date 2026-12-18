import { lstat, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import type { Dirent } from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { declaredContentBase, loadVaultConfig } from "@the-way-here/wiki-core";
import { isPathInside } from "../../path-policy.js";
import { DreamStore } from "../dreams/dream-store.js";
import { ContentManifestError, overlaps, readContentManifest } from "../storage/content-manifest.js";
import { MigrationRequestError, normalizeStorageLocation } from "../storage/content-migration.js";

export class KnowledgeBaseRequestError extends Error {
  constructor(readonly statusCode: number, message: string) {
    super(message);
  }
}

type KnowledgeBaseRegistry = Record<string, {
  name?: string;
  description?: string;
  paths?: { wiki?: string; sources?: string };
  storage?: unknown;
}>;
type RegistryEntry = KnowledgeBaseRegistry[string];

interface Registry { defaultKnowledgeBase?: unknown; paths?: { wiki?: unknown; sources?: unknown }; storage?: unknown; knowledgeBases: KnowledgeBaseRegistry }

export type DeletedKnowledgeBase = { id: string; name: string; fallbackId: string; filesKept?: boolean };
export type ExistingKnowledgeBaseAction = "open" | "already-open" | "replaces-empty";
export interface ExistingKnowledgeBasePlan {
  destination: string;
  updatedAt: string;
  defaultKnowledgeBase: string;
  knowledgeBases: Array<{ id: string; name: string; wiki: string; sources: string; action: ExistingKnowledgeBaseAction }>;
}
export interface OpenedKnowledgeBase { opened: Array<{ id: string; name: string }>; knowledgeBaseId: string }
export interface SharedLocationKnowledgeBase { id: string; name: string; destination: string }

async function readRegistry(configPath: string): Promise<{ source: string; document: YAML.Document; registry: Registry }> {
  let source: string;
  try { source = await readFile(configPath, "utf8"); }
  catch (error: any) {
    if (error?.code === "ENOENT") throw new KnowledgeBaseRequestError(409, "当前工作区还没有知识库配置");
    throw error;
  }
  const document = YAML.parseDocument(source);
  if (document.errors.length) throw new KnowledgeBaseRequestError(409, "知识库配置无法读取，请先修复 the-way-here.config.yaml");
  const raw = document.toJS() as Registry | null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new KnowledgeBaseRequestError(409, "知识库配置格式不正确");
  const knowledgeBases = raw.knowledgeBases && typeof raw.knowledgeBases === "object" && !Array.isArray(raw.knowledgeBases) ? raw.knowledgeBases : {};
  return { source, document, registry: { ...raw, knowledgeBases } };
}

/** A knowledge base's own declaration wins; otherwise the workspace-wide one applies. */
const registryBase = (vaultRoot: string, entry: RegistryEntry | undefined, storage: unknown) => declaredContentBase(vaultRoot, entry?.storage ?? storage);

/** Write the edited registry only if nobody changed it since it was read. */
async function commitRegistry(configPath: string, source: string, document: YAML.Document): Promise<void> {
  const temporary = path.join(path.dirname(configPath), `.the-way-here.config.${process.pid}.${Date.now()}.tmp`);
  try {
    await writeFile(temporary, document.toString(), { encoding: "utf8", flag: "wx" });
    if (await readFile(configPath, "utf8") !== source) throw new KnowledgeBaseRequestError(409, "配置已在别处更新，请刷新后重试");
    await rename(temporary, configPath);
  } finally { await rm(temporary, { force: true }); }
}

/** Put the previous registry text back, byte for byte, after a rejected change. */
async function restoreRegistry(configPath: string, source: string): Promise<void> {
  const temporary = path.join(path.dirname(configPath), `.the-way-here.config.${process.pid}.${Date.now()}.tmp`);
  try {
    await writeFile(temporary, source, { encoding: "utf8", flag: "wx" });
    await rename(temporary, configPath);
  } catch { await rm(temporary, { force: true }).catch(() => undefined); }
}

const readManifest = async (destination: string) => {
  try { return await readContentManifest(destination); }
  catch (error) {
    if (error instanceof ContentManifestError) throw new KnowledgeBaseRequestError(error.statusCode, error.message);
    throw error;
  }
};

/** Ids of knowledge bases whose content lives outside the workspace. Their files are
 * not this device's to delete, whatever sync service or disk holds them. */
export async function externalKnowledgeBaseIds(vaultRoot: string): Promise<string[]> {
  let registry: Registry;
  // A workspace without a registry (the browser default) registers nothing.
  try { ({ registry } = await readRegistry(path.join(vaultRoot, "the-way-here.config.yaml"))); }
  catch (error) { if (error instanceof KnowledgeBaseRequestError) return []; throw error; }
  const workspace = path.resolve(vaultRoot);
  return Object.entries(registry.knowledgeBases).filter(([, entry]) => !overlaps(workspace, registryBase(vaultRoot, entry, registry.storage))).map(([id]) => id);
}

/** Libraries of the content roots directly inside `documentsDir` that this device has not registered,
 * by name. A root without a readable manifest is left out and does not hide the others. */
export async function listSharedLocationKnowledgeBases(vaultRoot: string, documentsDir: string): Promise<SharedLocationKnowledgeBase[]> {
  let entries: Dirent[];
  try { entries = await readdir(documentsDir, { withFileTypes: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  let registered: Set<string>;
  // Without a readable registry nothing found here could be opened.
  try { registered = new Set(Object.keys((await readRegistry(path.join(vaultRoot, "the-way-here.config.yaml"))).registry.knowledgeBases)); }
  catch (error) { if (error instanceof KnowledgeBaseRequestError) return []; throw error; }
  const libraries: SharedLocationKnowledgeBase[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const destination = path.join(documentsDir, entry.name);
    const manifest = await readContentManifest(destination).catch((error: unknown) => { if (error instanceof ContentManifestError) return undefined; throw error; });
    for (const [id, { name }] of Object.entries(manifest?.knowledgeBases ?? {})) {
      if (!registered.has(id)) libraries.push({ id, name, destination });
    }
  }
  return libraries.sort((left, right) => left.name.localeCompare(right.name));
}

export async function createPersonalKnowledgeBase(vaultRoot: string, requestedName: unknown): Promise<{ id: string; name: string }> {
  const name = typeof requestedName === "string" ? requestedName.trim() : "";
  if (!name) throw new KnowledgeBaseRequestError(400, "请为知识库起一个名字");
  if ([...name].length > 40) throw new KnowledgeBaseRequestError(400, "知识库名称不能超过 40 个字符");

  const configPath = path.join(vaultRoot, "the-way-here.config.yaml");
  const { source, document, registry } = await readRegistry(configPath);
  const contentRoot = registryBase(vaultRoot, undefined, registry.storage);
  let id = "personal";
  for (let suffix = 2; registry.knowledgeBases[id]; suffix += 1) id = `personal-${suffix}`;

  const wiki = `app/${id}/wiki`;
  const sources = `app/${id}/sources`;
  const nextKnowledgeBases = {
    ...registry.knowledgeBases,
    [id]: {
      name,
      description: "你的私人材料与持续构建的个人知识库",
      paths: { wiki, sources },
    },
  };
  document.set("defaultKnowledgeBase", id);
  document.set("knowledgeBases", nextKnowledgeBases);

  await Promise.all([
    mkdir(path.join(contentRoot, wiki), { recursive: true }),
    mkdir(path.join(contentRoot, sources), { recursive: true }),
  ]);
  await commitRegistry(configPath, source, document);
  return { id, name };
}

/** A library that holds nothing but Finder's `.DS_Store` is treated as never used. */
async function isEmptyLibrary(directory: string): Promise<boolean> {
  const queue = [directory];
  let visited = 0;
  while (queue.length) {
    const current = queue.pop()!;
    let entries;
    try { entries = await readdir(current, { withFileTypes: true }); }
    catch (error: any) { if (error?.code === "ENOENT") continue; throw error; }
    for (const entry of entries) {
      if (entry.name !== ".DS_Store" && !entry.isDirectory()) return false;
      if (++visited > 5000) return false;
      if (entry.isDirectory() && !entry.isSymbolicLink()) queue.push(path.join(current, entry.name));
    }
  }
  return true;
}

/** Describe what opening the folder would do, or refuse it. The ids inside the folder
 * must match on every device because the content records them. */
export async function planExistingKnowledgeBase(vaultRoot: string, requested: unknown): Promise<ExistingKnowledgeBasePlan> {
  let destination: string;
  try { destination = await normalizeStorageLocation(vaultRoot, requested); }
  catch (error) {
    if (error instanceof MigrationRequestError) throw new KnowledgeBaseRequestError(error.statusCode, error.message);
    throw error;
  }
  const manifest = await readManifest(destination);
  const { registry } = await readRegistry(path.join(vaultRoot, "the-way-here.config.yaml"));
  const knowledgeBases: ExistingKnowledgeBasePlan["knowledgeBases"] = [];
  for (const [id, entry] of Object.entries(manifest.knowledgeBases)) {
    for (const relative of [entry.paths.wiki, entry.paths.sources]) {
      const info = await stat(path.join(destination, relative)).catch((error: any) => { if (error?.code === "ENOENT") return undefined; throw error; });
      if (!info?.isDirectory()) throw new KnowledgeBaseRequestError(409, `知识库「${entry.name}」的内容还没有同步到这台 Mac，请等同步完成后重试`);
    }
    const local = registry.knowledgeBases[id];
    let action: ExistingKnowledgeBaseAction = "open";
    if (local) {
      const base = registryBase(vaultRoot, local, registry.storage);
      const localName = typeof local.name === "string" && local.name.trim() ? local.name : id;
      if (base === destination) {
        if (local.paths?.wiki !== entry.paths.wiki || local.paths?.sources !== entry.paths.sources) {
          throw new KnowledgeBaseRequestError(409, `这台 Mac 对同一文件夹里的知识库「${localName}」登记的目录不一致，请先移除它再打开`);
        }
        action = "already-open";
      } else {
        const library = typeof local.paths?.wiki === "string" ? path.dirname(path.resolve(base, local.paths.wiki)) : "";
        if (!library || !await isEmptyLibrary(library)) {
          throw new KnowledgeBaseRequestError(409, `这台 Mac 上已经有一个使用相同标识的知识库「${localName}」。请先删除它，再打开这个文件夹。`);
        }
        action = "replaces-empty";
      }
    }
    knowledgeBases.push({ id, name: entry.name, wiki: entry.paths.wiki, sources: entry.paths.sources, action });
  }
  return { destination, updatedAt: manifest.updatedAt, defaultKnowledgeBase: manifest.defaultKnowledgeBase!, knowledgeBases };
}

export async function openExistingKnowledgeBase(vaultRoot: string, requested: unknown): Promise<OpenedKnowledgeBase> {
  const plan = await planExistingKnowledgeBase(vaultRoot, requested);
  const registering = plan.knowledgeBases.filter((item) => item.action !== "already-open");
  if (!registering.length) return { opened: [], knowledgeBaseId: plan.defaultKnowledgeBase };

  const configPath = path.join(vaultRoot, "the-way-here.config.yaml");
  const { source, document } = await readRegistry(configPath);
  const manifest = await readManifest(plan.destination);
  for (const { id } of registering) {
    document.setIn(["knowledgeBases", id], { ...manifest.knowledgeBases[id], storage: { contentRoot: plan.destination } });
  }
  document.set("defaultKnowledgeBase", plan.defaultKnowledgeBase);
  await commitRegistry(configPath, source, document);
  // The config loader is the validator for what the folder carried. Anything it
  // rejects puts the registry back the way it was.
  try {
    for (const { id } of plan.knowledgeBases) await loadVaultConfig(vaultRoot, id);
  } catch (error: any) {
    await restoreRegistry(configPath, source);
    throw new KnowledgeBaseRequestError(409, `文件夹里的知识库配置在这台 Mac 上无法使用：${error.message}`);
  }
  return { opened: registering.map(({ id, name }) => ({ id, name })), knowledgeBaseId: plan.defaultKnowledgeBase };
}

export async function deletePersonalKnowledgeBase(vaultRoot: string, requestedId: unknown): Promise<DeletedKnowledgeBase> {
  const id = typeof requestedId === "string" ? requestedId.trim() : "";
  if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) throw new KnowledgeBaseRequestError(400, "知识库 ID 无效");
  if (id.toLowerCase() === "demo") throw new KnowledgeBaseRequestError(403, "演示知识库不能删除");

  const configPath = path.join(vaultRoot, "the-way-here.config.yaml");
  const { source, document, registry } = await readRegistry(configPath);
  const target = registry.knowledgeBases[id];
  if (!target) throw new KnowledgeBaseRequestError(404, "知识库不存在，请刷新后重试");
  if (typeof target.paths?.wiki !== "string" || !target.paths.wiki.trim() || typeof target.paths.sources !== "string" || !target.paths.sources.trim()) {
    throw new KnowledgeBaseRequestError(409, "这个知识库没有独立目录，不能从界面删除");
  }

  const remaining = Object.fromEntries(Object.entries(registry.knowledgeBases).filter(([candidateId]) => candidateId !== id)) as KnowledgeBaseRegistry;
  const remainingIds = Object.keys(remaining);
  if (!remainingIds.length) throw new KnowledgeBaseRequestError(409, "至少需要保留一个知识库");
  const configuredDefault = typeof registry.defaultKnowledgeBase === "string" ? registry.defaultKnowledgeBase : "";
  const fallbackId = remaining[configuredDefault]
    ? configuredDefault
    : remainingIds.find((candidateId) => candidateId.toLowerCase() !== "demo") || remainingIds[0]!;

  const contentRoot = registryBase(vaultRoot, target, registry.storage);
  // Content outside the workspace belongs to the folder, not to this device: other
  // devices may be using the same files. Only the registration is removed here.
  const filesKept = !overlaps(path.resolve(vaultRoot), contentRoot);
  const staged: Array<{ original: string; temporary: string }> = [];
  if (!filesKept) {
    const managedRoots = ["vault", "app"].map((name) => path.resolve(contentRoot, name));
    const deletionPaths = [target.paths.wiki, target.paths.sources].map((entry) => path.resolve(contentRoot, entry));
    if (deletionPaths.some((candidate) => !managedRoots.some((root) => isPathInside(root, candidate)))) {
      throw new KnowledgeBaseRequestError(409, "这个知识库使用了自定义目录，请在文件系统中手动处理");
    }
    if (deletionPaths[0] === deletionPaths[1]
      || isPathInside(deletionPaths[0]!, deletionPaths[1]!)
      || isPathInside(deletionPaths[1]!, deletionPaths[0]!)) {
      throw new KnowledgeBaseRequestError(409, "知识库目录存在包含关系，不能安全删除");
    }
    // Each remaining library resolves against its own content location.
    const remainingPaths = Object.values(remaining).flatMap((entry) => {
      const base = registryBase(vaultRoot, entry, registry.storage);
      return [entry.paths?.wiki || registry.paths?.wiki, entry.paths?.sources || registry.paths?.sources]
        .filter((pathValue): pathValue is string => typeof pathValue === "string" && Boolean(pathValue.trim()))
        .map((pathValue) => path.resolve(base, pathValue));
    });
    if (deletionPaths.some((candidate) => remainingPaths.some((remainingPath) => candidate === remainingPath || isPathInside(candidate, remainingPath) || isPathInside(remainingPath, candidate)))) {
      throw new KnowledgeBaseRequestError(409, "这个知识库与其他空间共用目录，不能单独删除");
    }
    for (const [index, original] of deletionPaths.entries()) {
      try {
        const info = await lstat(original);
        if (!info.isDirectory() || info.isSymbolicLink()) throw new KnowledgeBaseRequestError(409, "知识库目录不是可安全删除的文件夹");
      } catch (error: any) {
        if (error?.code === "ENOENT") continue;
        throw error;
      }
      const temporary = path.join(path.dirname(original), `.${path.basename(original)}.deleting-${process.pid}-${Date.now()}-${index}`);
      await rename(original, temporary);
      staged.push({ original, temporary });
    }
  }

  try {
    document.set("defaultKnowledgeBase", fallbackId);
    document.set("knowledgeBases", remaining);
    await commitRegistry(configPath, source, document);
  } catch (error) {
    for (const entry of [...staged].reverse()) {
      try { await rename(entry.temporary, entry.original); } catch { /* Keep the original error. */ }
    }
    throw error;
  }

  await Promise.all(staged.map((entry) => rm(entry.temporary, { recursive: true, force: true })));
  // Work in progress on this device is meaningless without its library. The dream
  // archives stored with the content are left alone: the folder keeps them.
  await new DreamStore(vaultRoot).removeLibrary(id).catch(() => undefined);
  const name = typeof target.name === "string" && target.name.trim() ? target.name : id;
  return { id, name, fallbackId, ...(filesKept ? { filesKept: true } : {}) };
}

export async function renamePersonalKnowledgeBase(vaultRoot: string, requestedId: unknown, requestedName: unknown): Promise<{ id: string; name: string }> {
  const id = typeof requestedId === "string" ? requestedId.trim() : "";
  const name = typeof requestedName === "string" ? requestedName.trim() : "";
  if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) throw new KnowledgeBaseRequestError(400, "知识库 ID 无效");
  if (!name || [...name].length > 40) throw new KnowledgeBaseRequestError(400, "请输入 1–40 个字符的空间名称");
  const configPath = path.join(vaultRoot, "the-way-here.config.yaml");
  const { source, document } = await readRegistry(configPath);
  if (!document.hasIn(["knowledgeBases", id])) throw new KnowledgeBaseRequestError(404, "知识库不存在");
  document.setIn(["knowledgeBases", id, "name"], name);
  await commitRegistry(configPath, source, document);
  return { id, name };
}

/** Only a deliberate choice is written; an absent key already means “build iPhone records”. */
export async function setPhoneCaptureAutoBuild(vaultRoot: string, requestedId: unknown, enabled: unknown): Promise<void> {
  const id = typeof requestedId === "string" ? requestedId.trim() : "";
  if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) throw new KnowledgeBaseRequestError(400, "知识库 ID 无效");
  if (typeof enabled !== "boolean") throw new KnowledgeBaseRequestError(400, "自动构建设置无效");
  const configPath = path.join(vaultRoot, "the-way-here.config.yaml");
  const { source, document } = await readRegistry(configPath);
  if (!document.hasIn(["knowledgeBases", id])) throw new KnowledgeBaseRequestError(404, "知识库不存在");
  document.setIn(["knowledgeBases", id, "phoneCaptureAutoBuild"], enabled);
  await commitRegistry(configPath, source, document);
}
