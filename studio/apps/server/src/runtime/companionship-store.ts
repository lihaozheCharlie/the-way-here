import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { RunStore, stateRootForVault } from "@the-way-here/run-manager";
import { contentDirectory, loadVaultConfig } from "@the-way-here/wiki-core";

/** Persist the first known interaction per space, independently of deletable runs.
 * The date lives with the content, in `.the-way-here/companionship.json` next to the
 * Wiki, so every device that opens the same folder counts from the same day. */
export class CompanionshipStore {
  private pending = new Map<string, Promise<string>>();
  constructor(private root: string, private now = () => new Date()) {}

  startedAt(knowledgeBaseId: string): Promise<string> {
    const existing = this.pending.get(knowledgeBaseId);
    if (existing) return existing;
    const task = this.load(knowledgeBaseId).catch(error => { this.pending.delete(knowledgeBaseId); throw error; });
    this.pending.set(knowledgeBaseId, task);
    return task;
  }

  private parse(text: string): string {
    const stored = JSON.parse(text);
    if (typeof stored.startedAt === "string" && Number.isFinite(Date.parse(stored.startedAt))) return stored.startedAt;
    throw new Error("Invalid companionship start date");
  }

  private async read(file: string): Promise<string | undefined> {
    try { return this.parse(await readFile(file, "utf8")); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
  }

  private legacyFile(id: string) {
    return path.join(stateRootForVault(this.root), "companionship", `${createHash("sha256").update(id).digest("hex")}.json`);
  }

  private async load(id: string): Promise<string> {
    const legacyFile = this.legacyFile(id);
    const config = await loadVaultConfig(this.root, id);
    // Without a registered knowledge base there is no content folder to keep the date in;
    // it stays in app state as before.
    if (!config.knowledgeBases.some(base => base.id === id)) {
      const legacy = await this.read(legacyFile);
      return legacy ?? this.initialize(legacyFile, id);
    }
    const file = await contentDirectory(this.root, config, path.join(path.dirname(config.paths.wiki), ".the-way-here", "companionship.json"));
    const current = await this.read(file);
    if (current) return current;
    // An older version kept the date in app state. Move it once and leave the old file as a recovery copy.
    const legacy = await this.read(legacyFile);
    if (legacy) {
      await this.write(file, legacy);
      return legacy;
    }
    return this.initialize(file, id);
  }

  /** The earliest run of the library, or now when it has none. Another window or device
   * may write first: whatever is on disk afterwards wins. */
  private async initialize(file: string, id: string): Promise<string> {
    const now = this.now().getTime();
    const times = (await new RunStore(this.root).list()).filter(run => run.knowledgeBaseId === id).map(run => Date.parse(run.createdAt)).filter(time => Number.isFinite(time) && time <= now);
    const startedAt = new Date(Math.min(now, ...times)).toISOString();
    await this.write(file, startedAt);
    return await this.read(file) ?? startedAt;
  }

  private async write(file: string, startedAt: string) {
    await mkdir(path.dirname(file), { recursive: true });
    const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify({ startedAt }), { mode: 0o600, flag: "wx" });
      await rename(temporary, file);
    } finally { await rm(temporary, { force: true }); }
  }
}
