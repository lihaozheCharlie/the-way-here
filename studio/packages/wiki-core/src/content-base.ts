import { lstat } from "node:fs/promises";
import path from "node:path";
import { homedir } from "node:os";
import { toPosix } from "./page-paths.js";
import type { VaultConfig } from "@the-way-here/shared";

/** Absolute base for user content: `paths.wiki` / `paths.sources` and the
 * derived predictions directory resolve against it. Defaults to the workspace
 * root so existing workspaces behave exactly as before. */
export function contentBase(vaultRoot: string, config: VaultConfig): string {
  const configured = config.storage?.contentRoot;
  return configured ? path.resolve(configured) : path.resolve(vaultRoot);
}

/** Absolute base declared by a raw `storage` block of the registry, without loading
 * or validating the knowledge base. The literal `workspace` anchors the knowledge
 * base to the workspace root; an absent or unusable declaration falls back to it. */
export function declaredContentBase(vaultRoot: string, storage: unknown): string {
  const value = storage && typeof storage === "object" ? (storage as { contentRoot?: unknown }).contentRoot : undefined;
  if (typeof value === "string" && value.trim() && value !== "workspace") return path.resolve(expandHomePath(value.trim()));
  return path.resolve(vaultRoot);
}

/** Resolve a folder inside the content base, refusing symbolic links on the way. The
 * content is user-writable, so a link must not move app-written state elsewhere. */
export async function contentDirectory(vaultRoot: string, config: VaultConfig, relativeDir: string): Promise<string> {
  const base = contentBase(vaultRoot, config);
  const dir = resolveContentPath(vaultRoot, config, relativeDir);
  const relative = path.relative(base, dir);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("目录超出内容根边界");
  let current = base;
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part);
    try { if ((await lstat(current)).isSymbolicLink()) throw new Error(`${toPosix(relativeDir).split("/")[0]} 目录不允许符号链接`); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  return dir;
}

/** Resolve a content-relative path (page relativePath, KB path…) to disk. */
export function resolveContentPath(vaultRoot: string, config: VaultConfig, relativePath: string): string {
  return path.resolve(contentBase(vaultRoot, config), toPosix(relativePath));
}

/** True when `absolutePath` is the content base itself or lies inside it. */
export function isInsideContentBase(vaultRoot: string, config: VaultConfig, absolutePath: string): boolean {
  const base = contentBase(vaultRoot, config);
  const resolved = path.resolve(absolutePath);
  return resolved === base || resolved.startsWith(`${base}${path.sep}`);
}

/** Expand a leading `~` so users can paste Home-relative paths from Finder. */
export function expandHomePath(value: string): string {
  if (value === "~") return homedir();
  if (value.startsWith("~/") || value.startsWith("~\\")) return path.join(homedir(), value.slice(2));
  return value;
}
