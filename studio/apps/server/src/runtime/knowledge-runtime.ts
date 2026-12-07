import chokidar, { type FSWatcher } from "chokidar";
import path from "node:path";
import { WikiIndex, contentBase } from "@the-way-here/wiki-core";
import type { AgentRuntimeDescriptor } from "@the-way-here/shared";
import { createPersonalKnowledgeBase, deletePersonalKnowledgeBase, openExistingKnowledgeBase, renamePersonalKnowledgeBase, type DeletedKnowledgeBase, type OpenedKnowledgeBase } from "../modules/knowledge-bases/knowledge-base-manager.js";
import { refreshContentManifests } from "../modules/storage/content-manifest.js";
import { contentIssues } from "../services/content-issues.js";
import { StudioEvents } from "./studio-events.js";

/** Files of the library are not on this device yet, typically still downloading from a
 * synced folder. Work that rewrites the library has to wait for them. */
export class ContentNotReadyError extends Error {
  constructor(readonly missing: number) {
    super(`有 ${missing} 个文件还没有下载到这台 Mac（可能正在从 iCloud 同步），请等下载完成后再试`);
  }
}

export class KnowledgeRuntime {
  refreshSources?: (knowledgeBaseId?: string) => Promise<void>;
  /** Called when dreams or predictions in the content changed, often because another
   * device wrote them. Lets their owners reconcile before pages reload. */
  onLibraryChanged?: (knowledgeBaseId: string) => void;
  private activeIndex: WikiIndex;
  private watcher?: FSWatcher;
  private rebuildTimer?: NodeJS.Timeout;
  private libraryTimer?: NodeJS.Timeout;
  private mutationQueue: Promise<void> = Promise.resolve();

  private constructor(
    readonly vaultRoot: string,
    knowledgeBaseId: string | undefined,
    readonly events: StudioEvents,
  ) {
    this.activeIndex = new WikiIndex(vaultRoot, knowledgeBaseId);
  }

  static async create(vaultRoot: string, knowledgeBaseId: string | undefined, events = new StudioEvents()): Promise<KnowledgeRuntime> {
    const runtime = new KnowledgeRuntime(vaultRoot, knowledgeBaseId, events);
    await runtime.activeIndex.rebuild();
    runtime.watcher = runtime.watch(runtime.activeIndex);
    return runtime;
  }

  get index(): WikiIndex {
    return this.activeIndex;
  }

  async resolve(requestedId?: string): Promise<{ index: WikiIndex; config: WikiIndex["config"] }> {
    const targetId = requestedId || this.activeIndex.config.knowledgeBaseId;
    if (targetId === this.activeIndex.config.knowledgeBaseId) return { index: this.activeIndex, config: this.activeIndex.config };
    const targetIndex = new WikiIndex(this.vaultRoot, targetId);
    await targetIndex.rebuild();
    return { index: targetIndex, config: targetIndex.config };
  }

  async activate(nextId: string): Promise<void> {
    if (!nextId || nextId === this.activeIndex.config.knowledgeBaseId) return;
    const nextIndex = new WikiIndex(this.vaultRoot, nextId);
    await nextIndex.rebuild();
    clearTimeout(this.rebuildTimer);
    await this.watcher?.close();
    this.activeIndex = nextIndex;
    this.watcher = this.watch(nextIndex);
    this.events.broadcast("knowledge-base", { knowledgeBaseId: nextId, indexedAt: nextIndex.lastIndexedAt });
    this.events.broadcast("index", { knowledgeBaseId: nextId, at: nextIndex.lastIndexedAt });
  }

  serializeMutation<T>(operation: () => Promise<T>): Promise<T> {
    const task = this.mutationQueue.then(operation);
    this.mutationQueue = task.then(() => undefined, () => undefined);
    return task;
  }

  /** Re-read the active library from disk after its registration changed: its paths
   * and therefore the watched folders may point somewhere else now. */
  private async reloadActive(): Promise<void> {
    clearTimeout(this.rebuildTimer);
    clearTimeout(this.libraryTimer);
    await this.activeIndex.rebuild();
    await this.watcher?.close();
    this.watcher = this.watch(this.activeIndex);
    this.events.broadcast("knowledge-base", { knowledgeBaseId: this.activeIndex.config.knowledgeBaseId, indexedAt: this.activeIndex.lastIndexedAt });
    this.events.broadcast("index", { at: this.activeIndex.lastIndexedAt });
  }

  /** Registry changes reach the manifests of every reachable content location. */
  refreshManifests(): Promise<void> {
    return refreshContentManifests(this.vaultRoot, (error) => this.events.broadcast("index-error", { message: String(error), scope: "manifest" }));
  }

  createKnowledgeBase(name: unknown): Promise<{ id: string; name: string }> {
    return this.serializeMutation(async () => {
      const created = await createPersonalKnowledgeBase(this.vaultRoot, name);
      await this.refreshManifests();
      await this.activate(created.id);
      return created;
    });
  }

  /** Open a folder another device put a library into. The folder's manifest supplies
   * the ids, paths and settings, so both devices work on the same registered library. */
  openExistingKnowledgeBase(destination: unknown): Promise<OpenedKnowledgeBase> {
    return this.serializeMutation(async () => {
      const opened = await openExistingKnowledgeBase(this.vaultRoot, destination);
      await this.refreshManifests();
      // The active id may name a library whose location just changed.
      if (opened.knowledgeBaseId === this.activeIndex.config.knowledgeBaseId) await this.reloadActive();
      else await this.activate(opened.knowledgeBaseId);
      return opened;
    });
  }

  renameKnowledgeBase(knowledgeBaseId: unknown, name: unknown): Promise<{ id: string; name: string }> {
    return this.serializeMutation(async () => {
      const renamed = await renamePersonalKnowledgeBase(this.vaultRoot, knowledgeBaseId, name);
      await this.refreshManifests();
      await this.activeIndex.rebuild();
      this.events.broadcast("index", { knowledgeBaseId:this.activeIndex.config.knowledgeBaseId, at:this.activeIndex.lastIndexedAt });
      return renamed;
    });
  }

  deleteKnowledgeBase(knowledgeBaseId: unknown): Promise<DeletedKnowledgeBase> {
    return this.serializeMutation(async () => {
      const deletingActive = knowledgeBaseId === this.activeIndex.config.knowledgeBaseId;
      const deleted = await deletePersonalKnowledgeBase(this.vaultRoot, knowledgeBaseId);
      await this.refreshManifests();
      if (deletingActive) await this.activate(deleted.fallbackId);
      else {
        await this.activeIndex.rebuild();
        this.events.broadcast("knowledge-base", { knowledgeBaseId: this.activeIndex.config.knowledgeBaseId, deletedKnowledgeBaseId: deleted.id, indexedAt: this.activeIndex.lastIndexedAt });
        this.events.broadcast("index", { knowledgeBaseId: this.activeIndex.config.knowledgeBaseId, at: this.activeIndex.lastIndexedAt });
      }
      return deleted;
    });
  }

  /** Throw unless every file of the library is readable on this device. */
  async assertContentReady(requestedId?: string): Promise<void> {
    const { index } = await this.resolve(requestedId);
    const missing = index.unavailable.length;
    if (missing) throw new ContentNotReadyError(missing);
  }

  async rebuildIfActive(knowledgeBaseId: string): Promise<void> {
    if (knowledgeBaseId === this.activeIndex.config.knowledgeBaseId) await this.activeIndex.rebuild();
  }

  async vaultInfo(runtimes: AgentRuntimeDescriptor[] = []) {
    const index = this.activeIndex;
    const issues = await contentIssues(contentBase(this.vaultRoot, index.config)).catch(() => undefined);
    return {
      name: index.config.name,
      root: this.vaultRoot,
      knowledgeBaseId: index.config.knowledgeBaseId,
      knowledgeBases: index.config.knowledgeBases,
      adapter: index.config.adapter,
      pageCount: index.list({ sources: false }).length,
      sourceCount: index.list({ sources: true }).length,
      // Files still missing on this device; the page explains why building has to wait.
      unavailableFiles: index.unavailable.length,
      // Copies a sync service left behind; reading is unaffected, editing needs a decision.
      syncConflicts: issues?.conflictFiles ?? 0,
      lastIndexedAt: index.lastIndexedAt,
      categories: index.categoryCounts(),
      agentAvailable: runtimes.some((runtime) => runtime.available),
      runtimes,
    };
  }

  async close(): Promise<void> {
    this.events.close();
    clearTimeout(this.rebuildTimer);
    clearTimeout(this.libraryTimer);
    await this.watcher?.close();
  }

  private watch(watchedIndex: WikiIndex): FSWatcher {
    const libraries = libraryFolders(watchedIndex.config);
    const watcher = chokidar.watch([watchedIndex.config.paths.wiki, watchedIndex.config.paths.sources, ...Object.values(libraries)], {
      cwd: contentBase(this.vaultRoot, watchedIndex.config),
      ignoreInitial: true,
      // Sync providers (iCloud Drive) emit placeholder churn and dot-file noise;
      // none of it changes indexable Markdown.
      ignored: (targetPath: string) => {
        const name = path.basename(targetPath);
        return name.startsWith(".") || name.endsWith(".icloud") || name.endsWith(".nosync");
      },
      awaitWriteFinish: { stabilityThreshold: 350, pollInterval: 100 },
    });
    watcher.on("all", (eventName, changedPath) => {
      if (this.activeIndex !== watchedIndex) return;
      const library = Object.entries(libraries).find(([, folder]) => {
        const changed = String(changedPath).split(path.sep).join("/");
        return changed === folder || changed.startsWith(`${folder}/`);
      })?.[0];
      if (library) {
        // Dreams and predictions live in the content but not in the index. A change here
        // is often another device's result arriving, so pages only need to reload.
        clearTimeout(this.libraryTimer);
        this.libraryTimer = setTimeout(() => {
          this.events.broadcast("library", { knowledgeBaseId: watchedIndex.config.knowledgeBaseId, part: library, at: new Date().toISOString() });
          this.onLibraryChanged?.(watchedIndex.config.knowledgeBaseId);
        }, 500);
        return;
      }
      this.events.broadcast("file", { event: eventName, path: changedPath, at: new Date().toISOString() });
      clearTimeout(this.rebuildTimer);
      this.rebuildTimer = setTimeout(() => {
        void watchedIndex.rebuild().then(() => this.events.broadcast("index", { at: watchedIndex.lastIndexedAt, path: changedPath })).catch((error) => this.events.broadcast("index-error", { message: String(error), knowledgeBaseId: watchedIndex.config.knowledgeBaseId }));
      }, 500);
    });
    return watcher;
  }
}

/** Folders beside the Wiki that hold state another device may change, keyed by the
 * `part` reported in `library` events. Paths are relative to the content base. */
function libraryFolders(config: WikiIndex["config"]): Record<string, string> {
  const wiki = config.paths.wiki.replace(/\\/g, "/").replace(/\/$/, "");
  const library = path.posix.dirname(wiki);
  const at = (name: string) => library === "." || library === "/" ? name : `${library}/${name}`;
  return { dreams: at("dreams"), predictions: at("predictions") };
}
