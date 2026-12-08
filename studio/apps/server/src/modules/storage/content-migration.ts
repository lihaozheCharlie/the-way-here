import path from "node:path";
import { access, cp, lstat, lutimes, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import YAML from "yaml";
import { contentBase, expandHomePath, loadVaultConfig } from "@the-way-here/wiki-core";
import type { VaultConfig } from "@the-way-here/shared";
import { overlaps, refreshContentManifests, writeContentManifest } from "./content-manifest.js";

export class MigrationRequestError extends Error {
  constructor(readonly statusCode: number, message: string) {
    super(message);
  }
}

export interface MigrationEntry {
  knowledgeBaseId: string;
  name: string;
  /** KB content directory relative to the current content base. */
  relativePath: string;
  fromPath: string;
  toPath: string;
  fileCount: number;
}

export interface MigrationPlan {
  destination: string;
  knowledgeBaseId: string;
  entries: MigrationEntry[];
  /** The bundled demo stays anchored to the workspace. */
  stays: Array<{ knowledgeBaseId: string; name: string }>;
  warnings: string[];
}

type BusyChecker = (knowledgeBaseId: string) => Promise<boolean>;

/** Content that belongs to the device that produced it. It is never copied into a
 * location that other devices open. */
export function isDeviceLocalContent(relativePath: string): boolean {
  return /(^|\/)predictions\/\.runtime($|\/)/.test(relativePath.split(path.sep).join("/"));
}

async function countFiles(root: string, skip: (relativePath: string) => boolean = () => false): Promise<number> {
  let count = 0;
  const queue = [{ directory: root, relative: "" }];
  while (queue.length) {
    const { directory, relative } = queue.pop()!;
    let entries;
    try { entries = await readdir(directory, { withFileTypes: true }); }
    catch (error: any) { if (error?.code === "ENOENT") continue; throw error; }
    for (const entry of entries) {
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (skip(child)) continue;
      count += 1;
      if (entry.isDirectory() && !entry.isSymbolicLink()) queue.push({ directory: path.join(directory, entry.name), relative: child });
    }
  }
  return count;
}

/** `cp` copies bytes and modes but stamps every copy with the current time. The index, the
 * page list and search order by modification time, so a moved library keeps its own. */
async function copyTimes(from: string, to: string, skip: (relativePath: string) => boolean, relative = ""): Promise<void> {
  const info = await lstat(from);
  if (info.isDirectory()) {
    await Promise.all((await readdir(from)).map(async (name) => {
      const child = relative ? `${relative}/${name}` : name;
      if (!skip(child)) await copyTimes(path.join(from, name), path.join(to, name), skip, child);
    }));
  }
  // Links carry their own times; following one could touch a file outside the library.
  await lutimes(to, info.atimeMs / 1000, info.mtimeMs / 1000);
}

/** Validate a folder the user chose for knowledge base content: absolute, outside the
 * workspace, existing and writable. */
export async function normalizeStorageLocation(vaultRoot: string, requested: unknown): Promise<string> {
  if (typeof requested !== "string" || !requested.trim()) throw new MigrationRequestError(400, "请选择新的内容存储位置");
  const raw = expandHomePath(requested.trim());
  if (!path.isAbsolute(raw)) throw new MigrationRequestError(400, "存储位置必须是绝对路径（支持 ~ 前缀）");
  const destination = path.resolve(raw);
  if (overlaps(vaultRoot, destination)) throw new MigrationRequestError(400, "存储位置不能位于工作区内或包含工作区");
  let info;
  try { info = await stat(destination); }
  catch (error: any) { if (error?.code === "ENOENT") throw new MigrationRequestError(400, `存储位置不存在：${destination}`); throw error; }
  if (!info.isDirectory()) throw new MigrationRequestError(400, "存储位置必须是目录");
  const probe = path.join(destination, `.twh-write-probe-${process.pid}-${Date.now()}`);
  try {
    await writeFile(probe, "probe", { flag: "wx" });
    await rm(probe, { force: true });
  } catch {
    throw new MigrationRequestError(403, "没有该目录的写入权限，请重新选择");
  }
  return destination;
}

/** The move destination must also stay clear of the library's current location. */
export async function normalizeMigrationDestination(vaultRoot: string, config: VaultConfig, requested: unknown): Promise<string> {
  const destination = await normalizeStorageLocation(vaultRoot, requested);
  const current = contentBase(path.resolve(vaultRoot), config);
  if (overlaps(current, destination)) throw new MigrationRequestError(400, "存储位置与当前内容位置相同或互相嵌套");
  return destination;
}

/** One knowledge base moves per migration: the one the settings page shows. */
async function planFor(vaultRoot: string, destination: string, knowledgeBaseId: string): Promise<MigrationPlan> {
  const config = await loadVaultConfig(vaultRoot, knowledgeBaseId);
  const plan: MigrationPlan = { destination, knowledgeBaseId, entries: [], stays: [], warnings: [] };
  if (knowledgeBaseId.toLowerCase() === "demo" && contentBase(vaultRoot, config) === path.resolve(vaultRoot)) {
    plan.stays.push({ knowledgeBaseId, name: config.name });
    return plan;
  }
  const kbDir = path.posix.dirname(config.paths.wiki.replace(/\\/g, "/"));
  const relativePath = kbDir === "." || kbDir === "/" ? "" : kbDir.replace(/^\.\//, "").replace(/\/$/, "");
  if (!relativePath) {
    plan.stays.push({ knowledgeBaseId, name: config.name });
    plan.warnings.push(`知识库 ${config.name} 的内容目录直接位于内容根，跳过移动`);
    return plan;
  }
  const entry: MigrationEntry = {
    knowledgeBaseId,
    name: config.name,
    relativePath,
    fromPath: path.join(contentBase(vaultRoot, config), relativePath),
    toPath: path.join(destination, relativePath),
    fileCount: 0,
  };
  try { entry.fileCount = await countFiles(entry.fromPath, isDeviceLocalContent); }
  catch (error: any) { if (error?.code === "ENOENT") plan.warnings.push(`知识库 ${config.name} 的内容目录尚不存在，将只登记配置`); else throw error; }
  plan.entries.push(entry);
  return plan;
}

export async function planContentMigration(vaultRoot: string, requested: unknown, knowledgeBaseId: string): Promise<MigrationPlan> {
  const config = await loadVaultConfig(vaultRoot, knowledgeBaseId);
  const destination = await normalizeMigrationDestination(vaultRoot, config, requested);
  return planFor(vaultRoot, destination, knowledgeBaseId);
}

export async function applyContentMigration(
  vaultRoot: string,
  requested: unknown,
  isBusy: BusyChecker,
  knowledgeBaseId: string,
): Promise<{ destination: string; moved: MigrationEntry[]; warnings: string[] }> {
  const plan = await planContentMigration(vaultRoot, requested, knowledgeBaseId);
  if (!plan.entries.length) return { destination: plan.destination, moved: [], warnings: plan.warnings };
  for (const entry of plan.entries) {
    if (await isBusy(entry.knowledgeBaseId)) {
      throw new MigrationRequestError(409, `知识库 ${entry.name} 仍有任务进行中，请先完成或取消再迁移`);
    }
  }
  const copied: Array<{ toPath: string }> = [];
  try {
    for (const entry of plan.entries) {
      try { await access(entry.fromPath); } catch (error: any) { if (error?.code === "ENOENT") continue; throw error; }
      // Exclusive copy: an occupied destination aborts before the config flips.
      await cp(entry.fromPath, entry.toPath, {
        recursive: true, force: false, errorOnExist: true,
        filter: (source) => !isDeviceLocalContent(path.relative(entry.fromPath, source)),
      });
      copied.push({ toPath: entry.toPath });
      await copyTimes(entry.fromPath, entry.toPath, isDeviceLocalContent);
      const before = await countFiles(entry.fromPath, isDeviceLocalContent);
      const after = await countFiles(entry.toPath);
      if (after !== before) throw new MigrationRequestError(500, `复制校验失败（源 ${before} 项，目标 ${after} 项），已保留原目录`);
    }
  } catch (error) {
    for (const entry of copied) await rm(entry.toPath, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }

  // Atomic config flip. The original directories stay untouched as recovery copies.
  const previousBase = contentBase(vaultRoot, await loadVaultConfig(vaultRoot, knowledgeBaseId));
  const configPath = path.join(vaultRoot, "the-way-here.config.yaml");
  const source = await readFile(configPath, "utf8");
  const document = YAML.parseDocument(source);
  if (document.errors.length) throw new MigrationRequestError(409, "知识空间配置无法读取，已保留原目录，请修复配置后重试");
  const { destination } = plan;
  for (const entry of plan.entries) document.setIn(["knowledgeBases", entry.knowledgeBaseId, "storage", "contentRoot"], destination);
  const temporary = path.join(vaultRoot, `.the-way-here.config.${process.pid}.${Date.now()}.tmp`);
  await writeFile(temporary, document.toString(), { encoding: "utf8", flag: "wx" });
  try {
    if (await readFile(configPath, "utf8") !== source) throw new MigrationRequestError(409, "配置已在别处更新，请刷新后重试");
    await rename(temporary, configPath);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }

  // The new location gets its manifest. The old one keeps its recovery copy, but must
  // stop listing it as soon as no other library lives there. A failure here does not
  // undo the move; startup repairs the manifest.
  let manifestFailed = false;
  await refreshContentManifests(vaultRoot, () => { manifestFailed = true; });
  // The old location loses this library but keeps the entries other devices still open.
  if (!overlaps(vaultRoot, previousBase)) await writeContentManifest(vaultRoot, previousBase).catch(() => { manifestFailed = true; });
  const warnings = [...plan.warnings];
  if (manifestFailed) warnings.push("内容位置已切换，但知识库清单没有写入；下次启动时会自动补写。");
  return { destination, moved: plan.entries, warnings };
}
