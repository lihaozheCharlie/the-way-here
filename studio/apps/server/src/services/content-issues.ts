import path from "node:path";
import { readdir } from "node:fs/promises";

/** Sync artifacts a person should know about: files the provider evicted, and copies
 * it left behind when two devices changed one file. Names only; no file is opened. */
export interface ContentIssues { conflictFiles: number; iCloudPlaceholders: number; }

const TTL_MS = 120_000;
const cache = new Map<string, { at: number; value: ContentIssues }>();

/** The name a sync service gives a copy it could not merge: `name 2.md` beside
 * `name.md`. Only a numbered suffix counts, so ordinary names stay untouched. */
export function numberedCopyOf(name: string, siblings: Set<string>): boolean {
  const match = /^(.*?)[ ](\d+)(\.[A-Za-z0-9]+)?$/.exec(name);
  if (!match?.[1]) return false;
  const suffix = match[3] ?? "";
  return siblings.has(`${match[1]}${suffix}`) || siblings.has(match[1]!);
}

export async function contentIssues(root: string): Promise<ContentIssues> {
  const cached = cache.get(root);
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
  const issues: ContentIssues = { conflictFiles: 0, iCloudPlaceholders: 0 };
  const queue = [root];
  while (queue.length) {
    const current = queue.pop()!;
    let entries;
    try { entries = await readdir(current, { withFileTypes: true }); }
    catch (error: any) { if (error?.code === "ENOENT") continue; throw error; }
    const siblings = new Set(entries.map(entry => entry.name));
    for (const entry of entries) {
      if (entry.name.startsWith(".") && entry.name.endsWith(".icloud")) { issues.iCloudPlaceholders += 1; continue; }
      if (!entry.isFile()) {
        if (entry.isDirectory() && !entry.isSymbolicLink()) queue.push(path.join(current, entry.name));
        continue;
      }
      if (/(的副本|conflicted copy)/i.test(entry.name) || numberedCopyOf(entry.name, siblings)) issues.conflictFiles += 1;
    }
  }
  cache.set(root, { at: Date.now(), value: issues });
  return issues;
}
