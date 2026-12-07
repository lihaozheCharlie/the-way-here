import { createHash, randomUUID } from "node:crypto";
import { copyFile, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { stateRootForVault } from "@the-way-here/run-manager";
import { contentDirectory, loadVaultConfig } from "@the-way-here/wiki-core";
import type { AgentReasoningEffort, DreamCollection, DreamPointDescription, DreamRun, VaultConfig } from "@the-way-here/shared";

export interface StoredDream {
  version: 1;
  run: DreamRun;
  fingerprint: string;
  effort: AgentReasoningEffort;
  config: VaultConfig;
  retrying?: boolean;
}

export interface DreamLibraryState extends DreamCollection {
  descriptions: Record<string, DreamPointDescription>;
  discovered: string[];
  scannedWiki?: string[];
  freshPoints?: string[];
  conversations?: Record<string, DreamPointDescription>;
  deletedRuns?: string[];
}

export const dreamDigest = (data: string) => createHash("sha256").update(data).digest("hex");
export const isDreamRunId = (id: string) => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
export const isActiveDream = (run: DreamRun) => run.status === "queued" || run.status === "running";
/** A run that reached a result. Only these travel with the content. */
export const isFinishedDream = (run: DreamRun) => run.status === "ready" || run.status === "partial" || run.status === "insufficient";

/** Frozen evidence and the reader copy. Only the device running the dream can use them,
 * so they never travel with the content. */
export const transientFiles = ["decision-evidence.json", "review-evidence.json", "grounded-evidence.json", "bible-evidence.json", "inputs.json", "evidence-reader.py"];

const emptyCollection = (): DreamLibraryState => ({ descriptions: {}, discovered: [], favorites: [], insights: [] });
/**
 * Dreams live in two places.
 *
 * Work (app state, this device only): every run while it is in progress, plus runs
 * that failed or can be resumed. They hold frozen evidence and runtime sessions
 * that mean nothing on another device, and startup resumes whatever is active here.
 *
 * Library (`dreams/` next to the Wiki, inside the content): the collection and every
 * finished dream. It travels with the knowledge base, so each device that opens the
 * same folder shows the same dreams.
 */
export class DreamStore {
  private readonly workRoot: string;

  constructor(private readonly vaultRoot: string, stateRoot: string = stateRootForVault(vaultRoot)) {
    this.workRoot = path.join(stateRoot, "dreams");
  }

  private workLibrary(knowledgeBaseId: string) {
    return path.join(this.workRoot, dreamDigest(knowledgeBaseId));
  }

  /** `dreams/` inside the knowledge base's content directory, or undefined when the
   * knowledge base is no longer registered on this device. */
  private async sharedLibrary(knowledgeBaseId: string): Promise<string | undefined> {
    let config: VaultConfig;
    try { config = await loadVaultConfig(this.vaultRoot, knowledgeBaseId); }
    catch { return undefined; }
    return contentDirectory(this.vaultRoot, config, path.join(path.dirname(config.paths.wiki), "dreams"));
  }

  private async checked(target: string, directory: boolean): Promise<boolean> {
    try {
      const stat = await lstat(target);
      if (directory ? !stat.isDirectory() : !stat.isFile()) throw new Error("梦境存储路径类型无效");
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  }

  private async exists(target: string): Promise<boolean> {
    try { await lstat(target); return true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
  }

  /** The run's work directory on this device. */
  private async directory(knowledgeBaseId: string, id: string): Promise<string> {
    if (!isDreamRunId(id)) throw new Error("梦境任务 ID 无效");
    const library = this.workLibrary(knowledgeBaseId);
    const dir = path.join(library, id);
    for (const target of [path.dirname(this.workRoot), this.workRoot, library, dir]) await this.checked(target, true);
    return dir;
  }

  private async valid(state: StoredDream | undefined, knowledgeBaseId: string, id: string): Promise<StoredDream | undefined> {
    if (state && (state.version !== 1 || state.run?.id !== id || state.run.knowledgeBaseId !== knowledgeBaseId ||
      state.config?.knowledgeBaseId !== knowledgeBaseId)) throw new Error("梦境任务与知识库或存储版本不匹配");
    return state;
  }

  private async readJsonFile(file: string): Promise<any> {
    try { return JSON.parse(await readFile(file, "utf8")); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
  }

  /** Every readable run stored under `library`, skipping `exclude` ids and damaged directories. */
  private async readLibrary(library: string | undefined, ancestors: string[], knowledgeBaseId: string, exclude: Set<string>): Promise<StoredDream[]> {
    if (!library) return [];
    for (const target of ancestors) if (!await this.checked(target, true)) return [];
    let entries;
    try { entries = await readdir(library, { withFileTypes: true }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
    const states = await Promise.all(entries
      .filter(entry => entry.isDirectory() && isDreamRunId(entry.name) && !exclude.has(entry.name))
      .map(async entry => this.valid(await this.readJsonFile(path.join(library, entry.name, "state.json")), knowledgeBaseId, entry.name).catch(() => undefined)));
    return states.filter((state): state is StoredDream => !!state);
  }

  async list(knowledgeBaseId: string): Promise<StoredDream[]> {
    const deleted = new Set((await this.collection(knowledgeBaseId)).deletedRuns);
    const workLibrary = this.workLibrary(knowledgeBaseId);
    const work = (await this.readLibrary(workLibrary, [path.dirname(this.workRoot), this.workRoot], knowledgeBaseId, deleted));
    // This device's own copy knows more about its runs than the shared folder does.
    const shared = await this.readLibrary(await this.sharedLibrary(knowledgeBaseId), [], knowledgeBaseId,
      new Set([...deleted, ...work.map(state => state.run.id)]));
    return [...work, ...shared].sort((a, b) => b.run.createdAt.localeCompare(a.run.createdAt));
  }

  async load(knowledgeBaseId: string, id: string): Promise<StoredDream | undefined> {
    if ((await this.collection(knowledgeBaseId)).deletedRuns?.includes(id)) return;
    const local = await this.readState(knowledgeBaseId, id);
    if (local) return local;
    const library = await this.sharedLibrary(knowledgeBaseId);
    return library ? this.valid(await this.readJsonFile(path.join(library, id, "state.json")), knowledgeBaseId, id) : undefined;
  }

  /** True when the run's working files are on this device. Only then can it be resumed. */
  async hasWork(knowledgeBaseId: string, id: string): Promise<boolean> {
    if (!isDreamRunId(id)) return false;
    return this.exists(path.join(this.workLibrary(knowledgeBaseId), id, "state.json"));
  }

  private async readState(knowledgeBaseId: string, id: string): Promise<StoredDream | undefined> {
    return this.valid(await this.readJsonFile(path.join(this.workLibrary(knowledgeBaseId), id, "state.json")), knowledgeBaseId, id);
  }

  /** Record the run on this device; a run that reached its result also goes into the content. */
  async save(state: StoredDream) {
    await this.writeJson(state.run.knowledgeBaseId, state.run.id, "state.json", state);
    if (isFinishedDream(state.run)) await this.publish(state);
  }

  /** Copy a finished dream's kept files into the content. Frozen evidence and other
   * transient files stay behind because they belong to this device. */
  private async publish(state: StoredDream) {
    const library = await this.sharedLibrary(state.run.knowledgeBaseId);
    if (!library) return;
    const source = path.join(this.workLibrary(state.run.knowledgeBaseId), state.run.id);
    const target = path.join(library, state.run.id);
    let entries;
    try { entries = await readdir(source, { withFileTypes: true }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
    await mkdir(target, { recursive: true });
    for (const entry of entries) {
      if (!entry.isFile() || transientFiles.includes(entry.name)) continue;
      const temporary = path.join(target, `.${entry.name}.${randomUUID()}.tmp`);
      try {
        await copyFile(path.join(source, entry.name), temporary);
        await rename(temporary, path.join(target, entry.name));
      } finally { await rm(temporary, { force: true }); }
    }
  }

  /** Bring what an older version kept in app state into the content: the collection
   * and finished dreams. Work in progress is left where it is. Safe to repeat. */
  async migrateLibrary(knowledgeBaseId: string): Promise<void> {
    const library = await this.sharedLibrary(knowledgeBaseId);
    if (!library) return;
    const work = this.workLibrary(knowledgeBaseId);
    const legacy = path.join(work, "collection.json");
    if (!await this.exists(path.join(library, "collection.json")) && await this.exists(legacy)) {
      await mkdir(library, { recursive: true });
      await this.atomic(path.join(library, "collection.json"), await readFile(legacy, "utf8"));
    }
    for (const state of await this.readLibrary(work, [path.dirname(this.workRoot), this.workRoot], knowledgeBaseId, new Set())) {
      if (isFinishedDream(state.run) && !await this.exists(path.join(library, state.run.id))) await this.publish(state);
    }
  }

  async readJson<T>(knowledgeBaseId: string, id: string, name: string): Promise<T | undefined> {
    const file = await this.file(knowledgeBaseId, id, name);
    try {
      return JSON.parse(await readFile(file, "utf8")) as T;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
  }

  async writeJson(knowledgeBaseId: string, id: string, name: string, value: unknown) {
    await this.write(knowledgeBaseId, id, name, JSON.stringify(value));
  }

  async file(knowledgeBaseId: string, id: string, name: string) {
    if (!/^[a-z0-9-]+\.(?:json|py)$/.test(name)) throw new Error("梦境产物文件名无效");
    const file = path.join(await this.directory(knowledgeBaseId, id), name);
    await this.checked(file, false);
    return file;
  }

  private async collectionFile(knowledgeBaseId: string) {
    const library = await this.sharedLibrary(knowledgeBaseId);
    if (!library) return { file: "", exists: false };
    const file = path.join(library, "collection.json");
    return { file, exists: await this.checked(file, false) };
  }

  async collection(knowledgeBaseId: string): Promise<DreamLibraryState> {
    const { file, exists } = await this.collectionFile(knowledgeBaseId);
    return exists ? JSON.parse(await readFile(file, "utf8")) : emptyCollection();
  }

  async saveCollection(knowledgeBaseId: string, collection: DreamLibraryState) {
    const { file } = await this.collectionFile(knowledgeBaseId);
    if (!file) throw new Error("知识库已不存在，无法保存梦境收藏");
    await this.atomic(file, JSON.stringify(collection));
  }

  async write(knowledgeBaseId: string, id: string, name: string, content: string) {
    await this.atomic(await this.file(knowledgeBaseId, id, name), content);
  }

  private async atomic(file: string, content: string) {
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const temporary = file + "." + randomUUID() + ".tmp";
    try {
      await writeFile(temporary, content, { mode: 0o600, flag: "wx" });
      await rename(temporary, file);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  async remove(knowledgeBaseId: string, id: string, names: string[]) {
    for (const name of names) await rm(await this.file(knowledgeBaseId, id, name), { force: true });
  }

  /** Forget a run on this device and in the content. Deletions are published through
   * the collection's tombstones, which every device honours. */
  async removeRunFiles(knowledgeBaseId: string, id: string) {
    if (!isDreamRunId(id)) return;
    await rm(path.join(this.workLibrary(knowledgeBaseId), id), { recursive: true, force: true });
    const library = await this.sharedLibrary(knowledgeBaseId);
    if (library) await rm(path.join(library, id), { recursive: true, force: true });
  }

  /** Drop this device's work for a knowledge base. The content keeps its library. */
  async removeLibrary(knowledgeBaseId: string) {
    await rm(this.workLibrary(knowledgeBaseId), { recursive: true, force: true });
  }
}
