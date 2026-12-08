import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { contentBase, loadVaultConfig } from "@the-way-here/wiki-core";
import { CONTENT_MANIFEST_NAME, readContentManifest } from "./content-manifest.js";
import { applyContentMigration, MigrationRequestError, planContentMigration } from "./content-migration.js";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of cleanup.splice(0)) await close(); });

const keep = async (root: string) => { cleanup.push(() => rm(root, { recursive: true, force: true })); return root; };
const temporary = async (prefix: string) => keep(await mkdtemp(path.join(os.tmpdir(), prefix)));

/** A workspace holding `personal`, `personal-2` and the bundled demo. */
async function fixture() {
  const root = await temporary("twh-content-migration-");
  for (const directory of ["app/personal/wiki", "app/personal/sources/日记", "app/personal/predictions/.runtime", "app/personal-2/wiki", "app/personal-2/sources", "app/demo/wiki", "app/demo/sources"]) {
    await mkdir(path.join(root, directory), { recursive: true });
  }
  await writeFile(path.join(root, "the-way-here.config.yaml"), `version: 3
name: Anonymous space
defaultKnowledgeBase: personal
knowledgeBases:
  personal:
    name: Personal
    paths:
      wiki: app/personal/wiki
      sources: app/personal/sources
  personal-2:
    name: Second
    paths:
      wiki: app/personal-2/wiki
      sources: app/personal-2/sources
  demo:
    name: Demo
    paths:
      wiki: app/demo/wiki
      sources: app/demo/sources
`);
  await writeFile(path.join(root, "app/personal/sources/日记/2026-01-02.md"), "# 2026-01-02\n\n记录一句\n");
  await writeFile(path.join(root, "app/personal/wiki/00 总入口.md"), "# 入口\n");
  await writeFile(path.join(root, "app/personal/predictions/state.json"), "{}\n");
  await writeFile(path.join(root, "app/personal/predictions/.runtime/evidence.json"), "{}\n");
  await writeFile(path.join(root, "app/personal-2/wiki/second.md"), "# 第二个\n");
  await writeFile(path.join(root, "app/demo/wiki/log.md"), "# demo\n");
  return root;
}

const idle = async () => false;

describe("content migration", () => {
  it("plans a move for the current library only and keeps the bundled demo local", async () => {
    const root = await fixture();
    const destination = await temporary("twh-content-migration-dest-");
    const plan = await planContentMigration(root, destination, "personal");
    expect(plan.destination).toBe(path.resolve(destination));
    expect(plan.knowledgeBaseId).toBe("personal");
    expect(plan.entries.map((entry) => entry.knowledgeBaseId)).toEqual(["personal"]);
    expect(plan.entries[0]!.relativePath).toBe("app/personal");
    // Device-local runtime files are not part of what gets copied: four folders,
    // two Markdown files and the prediction result.
    expect(plan.entries[0]!.fileCount).toBe(7);
    expect(plan.stays).toEqual([]);
    expect(plan.warnings).toEqual([]);
    const demo = await planContentMigration(root, destination, "demo");
    expect(demo.entries).toEqual([]);
    expect(demo.stays.map((stay) => stay.knowledgeBaseId)).toEqual(["demo"]);
  });

  it("rejects destinations inside the workspace, relative paths and missing folders", async () => {
    const root = await fixture();
    await expect(planContentMigration(root, path.join(root, "inside"), "personal")).rejects.toThrow(MigrationRequestError);
    await expect(planContentMigration(root, "relative/path", "personal")).rejects.toThrow(MigrationRequestError);
    await expect(planContentMigration(root, "/nonexistent-twh-destination", "personal")).rejects.toThrow(MigrationRequestError);
  });

  it("copies the current library, records its own content root and leaves every other library alone", async () => {
    const root = await fixture();
    const destination = await temporary("twh-content-migration-dest-");
    const result = await applyContentMigration(root, destination, idle, "personal");
    expect(result.moved.map((entry) => entry.knowledgeBaseId)).toEqual(["personal"]);
    expect(result.warnings).toEqual([]);

    const yaml = await readFile(path.join(root, "the-way-here.config.yaml"), "utf8");
    expect(yaml).toContain(`contentRoot: ${path.resolve(destination)}`);
    expect(yaml.match(/contentRoot:/g)).toHaveLength(1);

    const moved = await loadVaultConfig(root, "personal");
    expect(moved.storage?.contentRoot).toBe(path.resolve(destination));
    expect(moved.paths.wiki).toBe("app/personal/wiki");
    await expect(stat(path.join(destination, "app/personal/wiki/00 总入口.md"))).resolves.toBeTruthy();
    await expect(stat(path.join(destination, "app/personal/predictions/state.json"))).resolves.toBeTruthy();
    await expect(stat(path.join(destination, "app/personal/predictions/.runtime"))).rejects.toMatchObject({ code: "ENOENT" });

    // Siblings and the bundled demo keep resolving against the workspace.
    const sibling = await loadVaultConfig(root, "personal-2");
    expect(sibling.storage).toBeUndefined();
    expect(contentBase(root, await loadVaultConfig(root, "demo"))).toBe(path.resolve(root));
    await expect(stat(path.join(root, "app/personal-2/wiki/second.md"))).resolves.toBeTruthy();
    await expect(stat(path.join(root, "app/demo/wiki/log.md"))).resolves.toBeTruthy();

    // Original directories remain as recovery copies until the user cleans them up.
    await expect(stat(path.join(root, "app/personal/wiki/00 总入口.md"))).resolves.toBeTruthy();

    // The folder now describes itself so another Mac can open the same library.
    expect(Object.keys((await readContentManifest(destination)).knowledgeBases)).toEqual(["personal"]);
    expect(await readFile(path.join(destination, CONTENT_MANIFEST_NAME), "utf8")).not.toContain("contentRoot");
  });

  it("keeps the modification times of the copied files and folders", async () => {
    const root = await fixture();
    const destination = await temporary("twh-content-migration-dest-");
    const earlier = new Date("2024-05-06T07:08:09.123Z");
    const page = path.join(root, "app/personal/wiki/00 总入口.md");
    const folder = path.join(root, "app/personal/sources/日记");
    await utimes(page, earlier, earlier);
    await utimes(folder, earlier, earlier);
    await applyContentMigration(root, destination, idle, "personal");
    const near = async (target: string) => Math.abs((await stat(target)).mtimeMs - earlier.getTime()) < 2;
    await expect(near(path.join(destination, "app/personal/wiki/00 总入口.md"))).resolves.toBe(true);
    await expect(near(path.join(destination, "app/personal/sources/日记"))).resolves.toBe(true);
    // The copy never sets its clocks on the recovery copy that stays behind.
    await expect(near(page)).resolves.toBe(true);
    await expect(near(folder)).resolves.toBe(true);
  });

  it("stops listing a location once its last library has moved out", async () => {
    const root = await fixture();
    const first = await temporary("twh-content-migration-dest-");
    const second = await temporary("twh-content-migration-dest-");
    await applyContentMigration(root, first, idle, "personal");
    await applyContentMigration(root, first, idle, "personal-2");
    expect(Object.keys((await readContentManifest(first)).knowledgeBases)).toEqual(["personal", "personal-2"]);

    await applyContentMigration(root, second, idle, "personal-2");
    // The recovery copy left in `first` stays on disk but is no longer openable as a whole.
    expect(Object.keys((await readContentManifest(first)).knowledgeBases)).toEqual(["personal"]);
    await expect(stat(path.join(first, "app/personal-2/wiki/second.md"))).resolves.toBeTruthy();
    expect(Object.keys((await readContentManifest(second)).knowledgeBases)).toEqual(["personal-2"]);

    await applyContentMigration(root, second, idle, "personal");
    await expect(stat(path.join(first, CONTENT_MANIFEST_NAME))).rejects.toMatchObject({ code: "ENOENT" });
    expect(Object.keys((await readContentManifest(second)).knowledgeBases).sort()).toEqual(["personal", "personal-2"]);
  });

  it("refuses to run while the knowledge base is busy", async () => {
    const root = await fixture();
    const destination = await temporary("twh-content-migration-dest-");
    await expect(applyContentMigration(root, destination, async (id) => id === "personal", "personal")).rejects.toThrow("任务进行中");
    expect((await loadVaultConfig(root, "personal")).storage).toBeUndefined();
  });

  it("does not modify the config when the copy fails midway", async () => {
    const root = await fixture();
    const destination = await temporary("twh-content-migration-dest-");
    // Pre-occupy the personal destination so errorOnExist aborts before the config flips.
    await mkdir(path.join(destination, "app/personal"), { recursive: true });
    await writeFile(path.join(destination, "app/personal", "occupied"), "x");
    await expect(applyContentMigration(root, destination, idle, "personal")).rejects.toBeTruthy();
    const yaml = await readFile(path.join(root, "the-way-here.config.yaml"), "utf8");
    expect(yaml).not.toContain("contentRoot");
    expect((await loadVaultConfig(root, "personal")).storage).toBeUndefined();
    await expect(stat(path.join(destination, CONTENT_MANIFEST_NAME))).rejects.toMatchObject({ code: "ENOENT" });
  });
});
