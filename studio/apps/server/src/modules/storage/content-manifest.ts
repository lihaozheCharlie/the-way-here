import { lstat, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { declaredContentBase, loadVaultConfig } from "@the-way-here/wiki-core";

/** Hidden file at the root of a content location. Another Mac reads it to recognise
 * the folder and register the same knowledge bases with the same ids and paths. */
export const CONTENT_MANIFEST_NAME = ".the-way-here.json";
export const CONTENT_MANIFEST_VERSION = 1;

/** Registry keys that only make sense on the device that wrote them: where its folders are,
 * and what this Mac does on its own, such as building iPhone records when it is idle. */
const DEVICE_ONLY_KEYS = ["storage", "sourceConnections", "phoneCaptureAutoBuild"];
const ID_PATTERN = /^[A-Za-z0-9_-]+$/;
/** Names a further declared path may use, such as the `rules` file a knowledge engine reads. */
const PATH_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/;

export class ContentManifestError extends Error {
  constructor(readonly statusCode: number, message: string) {
    super(message);
  }
}

export interface ManifestKnowledgeBase {
  name: string;
  /** The two content directories, plus any further path this library declares inside the folder. */
  paths: { wiki: string; sources: string; [key: string]: string };
  [key: string]: unknown;
}

export interface ContentManifest {
  formatVersion: number;
  updatedAt: string;
  defaultKnowledgeBase?: string;
  knowledgeBases: Record<string, ManifestKnowledgeBase>;
}

type RegistryEntry = Record<string, unknown>;
interface Registry { defaultKnowledgeBase?: unknown; storage?: unknown; knowledgeBases: Record<string, RegistryEntry> }

export const manifestFile = (contentRoot: string) => path.join(path.resolve(contentRoot), CONTENT_MANIFEST_NAME);

async function readRegistry(vaultRoot: string): Promise<Registry> {
  let source: string;
  try { source = await readFile(path.join(vaultRoot, "the-way-here.config.yaml"), "utf8"); }
  // A workspace still being created has nothing to publish yet.
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return { knowledgeBases: {} }; throw error; }
  const document = YAML.parseDocument(source);
  if (document.errors.length) throw new Error("知识空间配置无法读取");
  const raw = document.toJS() as Registry | null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { knowledgeBases: {} };
  return {
    defaultKnowledgeBase: raw.defaultKnowledgeBase,
    storage: raw.storage,
    knowledgeBases: raw.knowledgeBases && typeof raw.knowledgeBases === "object" && !Array.isArray(raw.knowledgeBases) ? raw.knowledgeBases : {},
  };
}

/** The manifest only carries what another device needs; absolute locations stay behind. */
function portableEntry(entry: RegistryEntry): RegistryEntry {
  return JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(entry).filter(([key]) => !DEVICE_ONLY_KEYS.includes(key)))));
}

/** Knowledge bases registered against `contentRoot`. `open` is false when the location
 * holds none, which means its manifest should not exist. */
export async function buildContentManifest(vaultRoot: string, contentRoot: string): Promise<{ manifest: ContentManifest; open: boolean }> {
  const registry = await readRegistry(vaultRoot);
  const target = path.resolve(contentRoot);
  const knowledgeBases: Record<string, ManifestKnowledgeBase> = {};
  for (const [id, entry] of Object.entries(registry.knowledgeBases)) {
    // The bundled demo never follows a content location.
    if (id.toLowerCase() === "demo" || !entry || typeof entry !== "object") continue;
    if (declaredContentBase(vaultRoot, entry.storage ?? registry.storage) !== target) continue;
    const portable = portableEntry(entry) as Partial<ManifestKnowledgeBase>;
    // Paths as the loader resolves them: a registry entry may leave them to the defaults.
    try {
      const config = await loadVaultConfig(vaultRoot, id);
      // The loader resolves the two content directories. Any other declared path (a rules
      // file, for example) travels exactly as this device registered it, or the library
      // would open elsewhere with fewer instructions than it has here.
      knowledgeBases[id] = { ...portable, name: config.name, paths: { ...portable.paths, wiki: config.paths.wiki, sources: config.paths.sources } };
    } catch {
      if (portable.paths?.wiki && portable.paths.sources) knowledgeBases[id] = portable as ManifestKnowledgeBase;
    }
  }
  const ids = Object.keys(knowledgeBases);
  if (!ids.length) return { manifest: { formatVersion: CONTENT_MANIFEST_VERSION, updatedAt: "", knowledgeBases }, open: false };
  const defaultKnowledgeBase = typeof registry.defaultKnowledgeBase === "string" && knowledgeBases[registry.defaultKnowledgeBase]
    ? registry.defaultKnowledgeBase
    : ids[0]!;
  return {
    manifest: { formatVersion: CONTENT_MANIFEST_VERSION, updatedAt: new Date().toISOString(), defaultKnowledgeBase, knowledgeBases },
    open: true,
  };
}

/** Every distinct content location named by the registry, workspace included. */
export async function registeredContentRoots(vaultRoot: string): Promise<string[]> {
  const registry = await readRegistry(vaultRoot);
  const roots = new Set<string>();
  for (const entry of Object.values(registry.knowledgeBases)) roots.add(declaredContentBase(vaultRoot, entry?.storage ?? registry.storage));
  return [...roots];
}

/** True when neither path contains the other. */
export function overlaps(first: string, second: string): boolean {
  const a = path.resolve(first), b = path.resolve(second);
  return a === b || a.startsWith(`${b}${path.sep}`) || b.startsWith(`${a}${path.sep}`);
}

/** A relative POSIX path that stays strictly inside `root`. */
function insideRoot(root: string, value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim() || value.includes("\\") || value.includes("\0")) return;
  const normalized = path.posix.normalize(value.trim().replace(/\/+$/, ""));
  if (!normalized || normalized === "." || normalized === ".." || normalized.startsWith("../") || path.posix.isAbsolute(normalized)) return;
  return path.resolve(root, normalized).startsWith(`${path.resolve(root)}${path.sep}`) ? normalized : undefined;
}

const NOT_A_CONTENT_LOCATION = "这个文件夹不是 The Way Here 放入的知识库位置";
const UNREADABLE_MANIFEST = "知识库清单无法读取，请在放入这个知识库的设备上重新打开应用后再试";

/** Read and validate the manifest of a content location. Device-only keys are dropped. */
export async function readContentManifest(contentRoot: string): Promise<ContentManifest> {
  let text: string;
  try { text = await readFile(manifestFile(contentRoot), "utf8"); }
  catch (error: any) {
    if (error?.code === "ENOENT" || error?.code === "EISDIR") throw new ContentManifestError(400, NOT_A_CONTENT_LOCATION);
    throw error;
  }
  let raw: any;
  try { raw = JSON.parse(text); } catch { throw new ContentManifestError(400, UNREADABLE_MANIFEST); }
  if (!raw || typeof raw !== "object" || !Number.isInteger(raw.formatVersion) || raw.formatVersion < 1) throw new ContentManifestError(400, UNREADABLE_MANIFEST);
  if (raw.formatVersion > CONTENT_MANIFEST_VERSION) throw new ContentManifestError(409, "这个知识库由更新版本的 The Way Here 放入，请先更新应用");
  const entries = raw.knowledgeBases as Record<string, any> | undefined;
  if (!entries || typeof entries !== "object" || Array.isArray(entries) || !Object.keys(entries).length) throw new ContentManifestError(400, UNREADABLE_MANIFEST);
  const knowledgeBases: Record<string, ManifestKnowledgeBase> = {};
  for (const [id, value] of Object.entries(entries)) {
    if (!ID_PATTERN.test(id) || id.toLowerCase() === "demo") throw new ContentManifestError(409, "知识库清单里有无法打开的知识库标识");
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new ContentManifestError(409, `知识库 ${id} 的清单内容无效`);
    const wiki = insideRoot(contentRoot, value.paths?.wiki), sources = insideRoot(contentRoot, value.paths?.sources);
    if (!wiki || !sources || wiki === sources) throw new ContentManifestError(409, `知识库 ${id} 的目录记录无效`);
    // Further paths only count when they stay inside the folder; one that points elsewhere
    // could not work on any other device, so it is left behind rather than trusted.
    const declared: Record<string, string> = {};
    for (const [key, declaredPath] of Object.entries(value.paths ?? {})) {
      const inside = PATH_KEY_PATTERN.test(key) ? insideRoot(contentRoot, declaredPath) : undefined;
      if (inside) declared[key] = inside;
    }
    const entry = { ...portableEntry(value), paths: { wiki, sources, ...declared } } as ManifestKnowledgeBase;
    if (typeof entry.name !== "string" || !entry.name.trim()) entry.name = id;
    knowledgeBases[id] = entry;
  }
  const defaultKnowledgeBase = typeof raw.defaultKnowledgeBase === "string" && knowledgeBases[raw.defaultKnowledgeBase]
    ? raw.defaultKnowledgeBase
    : Object.keys(knowledgeBases)[0]!;
  return {
    formatVersion: raw.formatVersion,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
    defaultKnowledgeBase,
    knowledgeBases,
  };
}

/** True when the text is a manifest that only a newer app knows how to read. */
function writtenByNewerApp(text: string): boolean {
  try {
    const version = (JSON.parse(text) as { formatVersion?: unknown } | null)?.formatVersion;
    return typeof version === "number" && version > CONTENT_MANIFEST_VERSION;
  } catch { return false; }
}

const stable = (manifest: ContentManifest) => JSON.stringify([manifest.formatVersion, manifest.defaultKnowledgeBase ?? null, manifest.knowledgeBases]);

/** Bring the manifest of `contentRoot` in line with this device's registry while keeping
 * the entries only another device knows about. The manifest is shared state: a device
 * that never registered a library in the folder must not drop it. Entries this device
 * no longer keeps there are removed, and an empty manifest takes the file away so nobody
 * opens a recovery copy left behind. Returns true when the file changed. A manifest
 * written by a newer app is left alone. */
export async function writeContentManifest(vaultRoot: string, contentRoot: string): Promise<boolean> {
  const file = manifestFile(contentRoot);
  const { manifest } = await buildContentManifest(vaultRoot, contentRoot);
  const ids = Object.keys((await readRegistry(vaultRoot)).knowledgeBases);
  let existing: ContentManifest | undefined;
  try {
    const text = await readFile(file, "utf8");
    if (writtenByNewerApp(text)) return false;
    try { existing = await readContentManifest(contentRoot); } catch { /* Damaged content is rebuilt below. */ }
  } catch (error: any) { if (error?.code !== "ENOENT") throw error; }

  const merged: ContentManifest["knowledgeBases"] = { ...(existing?.knowledgeBases ?? {}) };
  // Ids this device knows follow its registry: either they live here or they left.
  for (const id of ids) {
    if (manifest.knowledgeBases[id]) merged[id] = manifest.knowledgeBases[id]!;
    else delete merged[id];
  }
  if (!Object.keys(merged).length) {
    if (existing === undefined) return false;
    // Nobody claims this folder any more; take the manifest away with the last library.
    await rm(file, { force: true });
    return true;
  }
  const defaultKnowledgeBase = [manifest.defaultKnowledgeBase, existing?.defaultKnowledgeBase, Object.keys(merged)[0]]
    .find(id => typeof id === "string" && merged[id])!;
  const next: ContentManifest = { formatVersion: CONTENT_MANIFEST_VERSION, updatedAt: new Date().toISOString(), defaultKnowledgeBase, knowledgeBases: merged };
  if (existing && stable(existing) === stable(next)) return false;
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, { encoding: "utf8", flag: "wx", mode: 0o600 });
  try { await rename(temporary, file); }
  catch (error) { await rm(temporary, { force: true }); throw error; }
  return true;
}

/** Self-heal at startup: every reachable content location outside the workspace gets
 * the manifest its registered knowledge bases imply. An unreachable location is
 * skipped without report; other failures are reported, never thrown. */
export async function refreshContentManifests(vaultRoot: string, onError?: (error: unknown) => void): Promise<void> {
  const workspace = path.resolve(vaultRoot);
  for (const root of await registeredContentRoots(vaultRoot)) {
    if (overlaps(workspace, root)) continue;
    try {
      if (!(await lstat(root)).isDirectory()) continue;
      await writeContentManifest(vaultRoot, root);
    } catch (error: any) {
      if (error?.code !== "ENOENT") onError?.(error);
    }
  }
}
