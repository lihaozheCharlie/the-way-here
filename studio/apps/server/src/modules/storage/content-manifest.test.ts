import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CONTENT_MANIFEST_NAME, buildContentManifest, readContentManifest, refreshContentManifests, writeContentManifest,
} from "./content-manifest.js";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of cleanup.splice(0)) await close(); });

async function temporary(prefix: string) {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  return root;
}

/** A workspace plus an outside content location holding `personal` and `personal-2`. */
async function fixture() {
  const workspace = await temporary("twh-content-manifest-");
  const content = await temporary("twh-content-manifest-content-");
  await writeFile(path.join(workspace, "the-way-here.config.yaml"), `version: 3
defaultKnowledgeBase: personal
knowledgeBases:
  personal:
    name: Personal
    description: Mine
    storage:
      contentRoot: ${content}
    paths:
      wiki: app/personal/wiki
      sources: app/personal/sources
      rules: app/personal/rules.json
    validation:
      commands: []
    phoneCaptureAutoBuild: false
    sourceConnections:
      - id: c1
        path: /Users/example/Documents/notes
        autoBuild: false
        aiWritable: true
  personal-2:
    name: Second
    storage:
      contentRoot: ${content}
    paths:
      wiki: app/personal-2/wiki
      sources: app/personal-2/sources
  demo:
    name: Demo
    storage:
      contentRoot: workspace
    paths:
      wiki: app/demo/wiki
      sources: app/demo/sources
`);
  return { workspace, content };
}

describe("content manifest", () => {
  it("lists only knowledge bases stored in the location and leaves device-only keys behind", async () => {
    const { workspace, content } = await fixture();
    await expect(writeContentManifest(workspace, content)).resolves.toBe(true);
    const manifest = JSON.parse(await readFile(path.join(content, CONTENT_MANIFEST_NAME), "utf8"));
    expect(manifest.formatVersion).toBe(1);
    expect(manifest.defaultKnowledgeBase).toBe("personal");
    expect(Object.keys(manifest.knowledgeBases)).toEqual(["personal", "personal-2"]);
    // A rules file is declared under `paths` like the two directories; without it the
    // library would open elsewhere and silently skip its own derivations.
    expect(manifest.knowledgeBases.personal).toEqual({
      name: "Personal",
      description: "Mine",
      paths: { wiki: "app/personal/wiki", sources: "app/personal/sources", rules: "app/personal/rules.json" },
      validation: { commands: [] },
    });
    expect(manifest.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("does not rewrite an unchanged manifest and leaves other devices' locations alone", async () => {
    const { workspace, content } = await fixture();
    await writeContentManifest(workspace, content);
    const before = await readFile(path.join(content, CONTENT_MANIFEST_NAME), "utf8");
    await expect(writeContentManifest(workspace, content)).resolves.toBe(false);
    expect(await readFile(path.join(content, CONTENT_MANIFEST_NAME), "utf8")).toBe(before);

    // Forgetting every library of a location here must not delete the manifest another Mac still opens.
    await writeFile(path.join(workspace, "the-way-here.config.yaml"), `version: 3
knowledgeBases:
  demo:
    name: Demo
    paths:
      wiki: app/demo/wiki
      sources: app/demo/sources
`);
    await expect(writeContentManifest(workspace, content)).resolves.toBe(false);
    await expect(buildContentManifest(workspace, content)).resolves.toMatchObject({ open: false });
    expect(await readFile(path.join(content, CONTENT_MANIFEST_NAME), "utf8")).toBe(before);
  });

  it("keeps entries only another device knows", async () => {
    const { workspace, content } = await fixture();
    await writeContentManifest(workspace, content);
    // A second Mac added a library this registry never heard of.
    const manifest = JSON.parse(await readFile(path.join(content, CONTENT_MANIFEST_NAME), "utf8"));
    manifest.knowledgeBases["shared-only"] = { name: "Only there", paths: { wiki: "app/shared-only/wiki", sources: "app/shared-only/sources" } };
    await writeFile(path.join(content, CONTENT_MANIFEST_NAME), JSON.stringify(manifest));

    // This Mac moves `personal` elsewhere: only that entry goes away.
    const elsewhere = await temporary("twh-content-manifest-elsewhere-");
    const config = await readFile(path.join(workspace, "the-way-here.config.yaml"), "utf8");
    await writeFile(path.join(workspace, "the-way-here.config.yaml"), config.replace(
      "    storage:\n      contentRoot: " + content,
      "    storage:\n      contentRoot: " + elsewhere,
    ));
    await expect(writeContentManifest(workspace, content)).resolves.toBe(true);
    expect(Object.keys((await readContentManifest(content)).knowledgeBases).sort()).toEqual(["personal-2", "shared-only"]);

    // A Mac that never heard of `shared-only` keeps it too.
    const second = await temporary("twh-content-manifest-second-");
    await writeFile(path.join(second, "the-way-here.config.yaml"), `version: 3
knowledgeBases:
  personal-2:
    name: Second
    storage:
      contentRoot: ${content}
    paths:
      wiki: app/personal-2/wiki
      sources: app/personal-2/sources
`);
    await writeContentManifest(second, content);
    expect(Object.keys((await readContentManifest(content)).knowledgeBases).sort()).toEqual(["personal-2", "shared-only"]);
  });

  it("follows the global content root for knowledge bases without their own declaration", async () => {
    const workspace = await temporary("twh-content-manifest-");
    const content = await temporary("twh-content-manifest-content-");
    await writeFile(path.join(workspace, "the-way-here.config.yaml"), `version: 3
storage:
  contentRoot: ${content}
knowledgeBases:
  personal:
    name: Personal
    paths:
      wiki: app/personal/wiki
      sources: app/personal/sources
  demo:
    name: Demo
    storage:
      contentRoot: workspace
    paths:
      wiki: app/demo/wiki
      sources: app/demo/sources
`);
    const { manifest, open } = await buildContentManifest(workspace, content);
    expect(open).toBe(true);
    expect(Object.keys(manifest.knowledgeBases)).toEqual(["personal"]);
    await expect(buildContentManifest(workspace, workspace)).resolves.toMatchObject({ open: false });
  });

  it("never overwrites a manifest written by a newer app", async () => {
    const { workspace, content } = await fixture();
    const newer = JSON.stringify({ formatVersion: 99, knowledgeBases: { personal: { name: "Personal", paths: { wiki: "app/personal/wiki", sources: "app/personal/sources" } }, extra: "kept" } });
    await writeFile(path.join(content, CONTENT_MANIFEST_NAME), newer);
    await expect(writeContentManifest(workspace, content)).resolves.toBe(false);
    expect(await readFile(path.join(content, CONTENT_MANIFEST_NAME), "utf8")).toBe(newer);
    await expect(readContentManifest(content)).rejects.toMatchObject({ statusCode: 409, message: "这个知识库由更新版本的 The Way Here 放入，请先更新应用" });
  });

  it("replaces a damaged manifest with what the registry implies", async () => {
    const { workspace, content } = await fixture();
    await writeFile(path.join(content, CONTENT_MANIFEST_NAME), "{ not json");
    await expect(writeContentManifest(workspace, content)).resolves.toBe(true);
    expect(Object.keys((await readContentManifest(content)).knowledgeBases)).toEqual(["personal", "personal-2"]);
  });
});

describe("reading a content manifest", () => {
  it("recognises a missing manifest as a plain folder", async () => {
    const content = await temporary("twh-content-manifest-plain-");
    await expect(readContentManifest(content)).rejects.toMatchObject({ statusCode: 400, message: "这个文件夹不是 The Way Here 放入的知识库位置" });
    await writeFile(path.join(content, CONTENT_MANIFEST_NAME), "{ broken");
    await expect(readContentManifest(content)).rejects.toMatchObject({ statusCode: 400 });
  });

  it("drops device-only keys and falls back to the first entry for the default", async () => {
    const content = await temporary("twh-content-manifest-read-");
    await writeFile(path.join(content, CONTENT_MANIFEST_NAME), JSON.stringify({
      formatVersion: 1,
      updatedAt: "2026-12-07T00:00:00.000Z",
      knowledgeBases: {
        alpha: { name: "Alpha", storage: { contentRoot: "/Users/someone/elsewhere" }, sourceConnections: [{ id: "x" }], phoneCaptureAutoBuild: true, paths: { wiki: "app/alpha/wiki", sources: "app/alpha/sources" } },
      },
    }));
    const manifest = await readContentManifest(content);
    expect(manifest.defaultKnowledgeBase).toBe("alpha");
    expect(manifest.knowledgeBases.alpha).toEqual({ name: "Alpha", paths: { wiki: "app/alpha/wiki", sources: "app/alpha/sources" } });
    expect(manifest.updatedAt).toBe("2026-12-07T00:00:00.000Z");
  });

  it("keeps further declared paths inside the folder and leaves unsafe ones behind", async () => {
    const content = await temporary("twh-content-manifest-paths-");
    await writeFile(path.join(content, CONTENT_MANIFEST_NAME), JSON.stringify({
      formatVersion: 1,
      knowledgeBases: {
        alpha: { name: "Alpha", paths: {
          wiki: "app/alpha/wiki", sources: "app/alpha/sources", rules: "app/alpha/rules.json",
          escaping: "../elsewhere/rules.json", absolute: "/Users/someone/rules.json", "bad key": "app/alpha/x.json", "not-a-path": 7,
        } },
      },
    }));
    expect((await readContentManifest(content)).knowledgeBases.alpha!.paths).toEqual({ wiki: "app/alpha/wiki", sources: "app/alpha/sources", rules: "app/alpha/rules.json" });
  });

  it("rejects identifiers, escaping paths and empty listings", async () => {
    const content = await temporary("twh-content-manifest-invalid-");
    const file = path.join(content, CONTENT_MANIFEST_NAME);
    const entry = (paths: unknown, name = "Alpha") => ({ name, paths });
    const write = (knowledgeBases: unknown) => writeFile(file, JSON.stringify({ formatVersion: 1, knowledgeBases }));
    await write({ demo: entry({ wiki: "app/demo/wiki", sources: "app/demo/sources" }) });
    await expect(readContentManifest(content)).rejects.toMatchObject({ statusCode: 409, message: "知识库清单里有无法打开的知识库标识" });
    await write({ "../escape": entry({ wiki: "a/wiki", sources: "a/sources" }) });
    await expect(readContentManifest(content)).rejects.toMatchObject({ statusCode: 409, message: "知识库清单里有无法打开的知识库标识" });
    for (const paths of [
      { wiki: "../outside/wiki", sources: "a/sources" },
      { wiki: "/absolute/wiki", sources: "a/sources" },
      { wiki: "a/wiki", sources: "a/wiki" },
      { wiki: "", sources: "a/sources" },
    ]) {
      await write({ alpha: entry(paths) });
      await expect(readContentManifest(content)).rejects.toMatchObject({ statusCode: 409, message: "知识库 alpha 的目录记录无效" });
    }
    await write({ alpha: "not-an-object" });
    await expect(readContentManifest(content)).rejects.toMatchObject({ statusCode: 409, message: "知识库 alpha 的清单内容无效" });
    await write({});
    await expect(readContentManifest(content)).rejects.toMatchObject({ statusCode: 400 });
    await write({ alpha: { paths: { wiki: "a/wiki", sources: "a/sources" } } });
    expect((await readContentManifest(content)).knowledgeBases.alpha!.name).toBe("alpha");
  });
});

describe("refreshing manifests at startup", () => {
  it("heals a missing manifest outside the workspace and skips unreachable locations", async () => {
    const { workspace, content } = await fixture();
    const errors: unknown[] = [];
    await writeFile(path.join(workspace, "the-way-here.config.yaml"), `version: 3
defaultKnowledgeBase: personal
knowledgeBases:
  personal:
    name: Personal
    storage:
      contentRoot: ${content}
    paths:
      wiki: app/personal/wiki
      sources: app/personal/sources
  demo:
    name: Demo
    storage:
      contentRoot: workspace
    paths:
      wiki: app/demo/wiki
      sources: app/demo/sources
  gone:
    name: Gone
    storage:
      contentRoot: ${path.join(content, "unplugged-drive")}
    paths:
      wiki: app/gone/wiki
      sources: app/gone/sources
`);
    await expect(refreshContentManifests(workspace, error => errors.push(error))).resolves.toBeUndefined();
    expect(errors).toEqual([]);
    expect(Object.keys((await readContentManifest(content)).knowledgeBases)).toEqual(["personal"]);
    // The workspace itself never gets a manifest.
    await expect(stat(path.join(workspace, CONTENT_MANIFEST_NAME))).rejects.toMatchObject({ code: "ENOENT" });
  });
});
