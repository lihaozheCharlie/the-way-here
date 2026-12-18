import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { createPersonalKnowledgeBase, deletePersonalKnowledgeBase, externalKnowledgeBaseIds, listSharedLocationKnowledgeBases, openExistingKnowledgeBase, planExistingKnowledgeBase, renamePersonalKnowledgeBase } from "./knowledge-base-manager.js";
import { DreamStore } from "../dreams/dream-store.js";
import { loadVaultConfig } from "@the-way-here/wiki-core";
import { CONTENT_MANIFEST_NAME, writeContentManifest } from "../storage/content-manifest.js";

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("personal knowledge base creation", () => {
  it("registers an isolated personal library and makes it the configured default", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "the-way-here-create-"));
    temporaryRoots.push(root);
    await writeFile(path.join(root, "the-way-here.config.yaml"), `version: 3
defaultKnowledgeBase: demo
knowledgeBases:
  demo:
    name: Anonymous Demo
    paths:
      wiki: vault/demo/wiki
      sources: vault/demo/sources
`, "utf8");

    await expect(createPersonalKnowledgeBase(root, "我的生活记录")).resolves.toEqual({ id: "personal", name: "我的生活记录" });
    const config = YAML.parse(await readFile(path.join(root, "the-way-here.config.yaml"), "utf8"));
    expect(config).toMatchObject({
      defaultKnowledgeBase: "personal",
      knowledgeBases: {
        demo: { name: "Anonymous Demo" },
        personal: {
          name: "我的生活记录",
          paths: { wiki: "app/personal/wiki", sources: "app/personal/sources" },
        },
      },
    });
    await expect(access(path.join(root, "app/personal/wiki"))).resolves.toBeUndefined();
    await expect(access(path.join(root, "app/personal/sources"))).resolves.toBeUndefined();
  });

  it("keeps existing personal libraries and chooses a new id", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "the-way-here-create-"));
    temporaryRoots.push(root);
    await writeFile(path.join(root, "the-way-here.config.yaml"), `version: 3
knowledgeBases:
  demo: {}
  personal: {}
`, "utf8");

    await expect(createPersonalKnowledgeBase(root, "第二个知识库")).resolves.toMatchObject({ id: "personal-2" });
  });

  it("rejects an empty name without changing the registry", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "the-way-here-create-"));
    temporaryRoots.push(root);
    const original = "version: 3\nknowledgeBases:\n  demo: {}\n";
    await writeFile(path.join(root, "the-way-here.config.yaml"), original, "utf8");

    await expect(createPersonalKnowledgeBase(root, "   ")).rejects.toThrow("请为知识库起一个名字");
    await expect(readFile(path.join(root, "the-way-here.config.yaml"), "utf8")).resolves.toBe(original);
  });
});

describe("personal knowledge base deletion", () => {
  it("removes the registered private directories and selects a safe fallback", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "the-way-here-delete-"));
    temporaryRoots.push(root);
    await writeFile(path.join(root, "the-way-here.config.yaml"), `version: 3
defaultKnowledgeBase: personal
knowledgeBases:
  demo:
    name: Anonymous Demo
    paths:
      wiki: vault/demo/wiki
      sources: vault/demo/sources
  personal:
    name: 我的生活
    paths:
      wiki: vault/personal/wiki
      sources: vault/personal/sources
`, "utf8");
    await Promise.all([
      mkdir(path.join(root, "vault/personal/wiki"), { recursive: true }),
      mkdir(path.join(root, "vault/personal/sources"), { recursive: true }),
    ]);
    await writeFile(path.join(root, "vault/personal/sources/日记.md"), "# 日记\n", "utf8");
    const dreams = new DreamStore(root);
    const runId = "0f0e0d0c-0b0a-0908-0706-050403020100";
    await dreams.writeJson("personal", runId, "state.json", { version: 1 });
    await dreams.writeJson("demo", runId, "state.json", { version: 1, config: { knowledgeBaseId: "demo" }, run: { id: runId, knowledgeBaseId: "demo" } });

    await expect(deletePersonalKnowledgeBase(root, "personal")).resolves.toEqual({ id: "personal", name: "我的生活", fallbackId: "demo" });
    const config = YAML.parse(await readFile(path.join(root, "the-way-here.config.yaml"), "utf8"));
    expect(config.defaultKnowledgeBase).toBe("demo");
    expect(config.knowledgeBases.personal).toBeUndefined();
    await expect(access(path.join(root, "vault/personal/wiki"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(access(path.join(root, "vault/personal/sources"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(dreams.load("personal", "0f0e0d0c-0b0a-0908-0706-050403020100")).resolves.toBeUndefined();
    await expect(dreams.load("demo", "0f0e0d0c-0b0a-0908-0706-050403020100")).resolves.toBeDefined();
  });

  it("protects the anonymous demo knowledge base", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "the-way-here-delete-"));
    temporaryRoots.push(root);
    const original = `version: 3
defaultKnowledgeBase: demo
knowledgeBases:
  demo:
    paths:
      wiki: vault/demo/wiki
      sources: vault/demo/sources
  personal:
    paths:
      wiki: vault/personal/wiki
      sources: vault/personal/sources
`;
    await writeFile(path.join(root, "the-way-here.config.yaml"), original, "utf8");

    await expect(deletePersonalKnowledgeBase(root, "demo")).rejects.toThrow("演示知识库不能删除");
    await expect(readFile(path.join(root, "the-way-here.config.yaml"), "utf8")).resolves.toBe(original);
  });

  it("refuses to delete custom directories outside the managed vault area", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "the-way-here-delete-"));
    temporaryRoots.push(root);
    await writeFile(path.join(root, "the-way-here.config.yaml"), `version: 3
knowledgeBases:
  demo:
    paths:
      wiki: vault/demo/wiki
      sources: vault/demo/sources
  personal:
    paths:
      wiki: external/wiki
      sources: external/sources
`, "utf8");

    await expect(deletePersonalKnowledgeBase(root, "personal")).rejects.toThrow("使用了自定义目录");
  });
});


describe("knowledge base renaming", () => {
  it("changes only the selected name and rejects invalid or missing targets", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "twh-rename-")); temporaryRoots.push(root);
    const configPath = path.join(root, "the-way-here.config.yaml");
    const original = {version:3, defaultKnowledgeBase:"demo", knowledgeBases:{demo:{name:"Anonymous", paths:{wiki:"vault/demo/wiki",sources:"vault/demo/sources"}}, personal:{name:"Mine",paths:{wiki:"app/personal/wiki",sources:"app/personal/sources"}}}};
    await writeFile(configPath,YAML.stringify(original));
    await expect(renamePersonalKnowledgeBase(root,"personal","  New name  ")).resolves.toEqual({id:"personal",name:"New name"});
    expect(YAML.parse(await readFile(configPath,"utf8"))).toEqual({...original,knowledgeBases:{...original.knowledgeBases,personal:{...original.knowledgeBases.personal,name:"New name"}}});
    const saved = await readFile(configPath,"utf8");
    for(const [id,name] of [["personal"," "],["../demo","Unsafe"],["missing","Absent"],["personal","x".repeat(41)]]) await expect(renamePersonalKnowledgeBase(root,id,name)).rejects.toThrow();
    expect(await readFile(configPath,"utf8")).toBe(saved);
  });
});

describe("opening a folder another Mac put a library into", () => {
  /** The other Mac moved both personal libraries into `destination`; this Mac only has the demo. */
  async function sharedFolder() {
    const mac1 = await mkdtemp(path.join(os.tmpdir(), "the-way-here-mac1-")); temporaryRoots.push(mac1);
    const destination = await mkdtemp(path.join(os.tmpdir(), "the-way-here-shared-")); temporaryRoots.push(destination);
    await writeFile(path.join(mac1, "the-way-here.config.yaml"), `version: 3
defaultKnowledgeBase: personal
validation:
  commands:
    - [python3, knowledge-engine/tools/validate_wiki_links.py]
knowledgeBases:
  personal:
    name: 我的生活
    storage:
      contentRoot: ${destination}
    paths:
      wiki: app/personal/wiki
      sources: app/personal/sources
      rules: app/personal/rules.json
    validation:
      commands: []
    sourceConnections:
      - id: c1
        path: /Users/someone/Documents/notes
        autoBuild: false
        aiWritable: false
  personal-2:
    name: 第二个
    storage:
      contentRoot: ${destination}
    paths:
      wiki: app/personal-2/wiki
      sources: app/personal-2/sources
`);
    for (const directory of ["app/personal/wiki", "app/personal/sources", "app/personal-2/wiki", "app/personal-2/sources"]) {
      await mkdir(path.join(destination, directory), { recursive: true });
    }
    await writeFile(path.join(destination, "app/personal/wiki/00.md"), "# 入口\n");
    await writeFile(path.join(destination, "app/personal-2/wiki/second.md"), "# 第二个\n");
    await writeContentManifest(mac1, destination);
    const mac2 = await mkdtemp(path.join(os.tmpdir(), "the-way-here-mac2-")); temporaryRoots.push(mac2);
    await writeFile(path.join(mac2, "the-way-here.config.yaml"), `version: 3
defaultKnowledgeBase: demo
knowledgeBases:
  demo:
    name: Anonymous Demo
    paths:
      wiki: app/demo/wiki
      sources: app/demo/sources
`, "utf8");
    return { mac2, destination, configPath: path.join(mac2, "the-way-here.config.yaml") };
  }

  it("registers the folder's libraries under their own ids, paths and settings", async () => {
    const { mac2, destination, configPath } = await sharedFolder();
    const plan = await planExistingKnowledgeBase(mac2, destination);
    expect(plan.defaultKnowledgeBase).toBe("personal");
    expect(plan.knowledgeBases.map(({ id, name, action }) => [id, name, action])).toEqual([["personal", "我的生活", "open"], ["personal-2", "第二个", "open"]]);

    await expect(openExistingKnowledgeBase(mac2, destination)).resolves.toEqual({
      opened: [{ id: "personal", name: "我的生活" }, { id: "personal-2", name: "第二个" }],
      knowledgeBaseId: "personal",
    });
    const config = YAML.parse(await readFile(configPath, "utf8"));
    expect(config.defaultKnowledgeBase).toBe("personal");
    expect(config.knowledgeBases.personal).toEqual({
      name: "我的生活",
      // The declared rules file travels with the library; here it resolves inside the folder.
      paths: { wiki: "app/personal/wiki", sources: "app/personal/sources", rules: "app/personal/rules.json" },
      validation: { commands: [] },
      storage: { contentRoot: destination },
    });
    // What the folder carried decides how the library is maintained here; the other
    // Mac's folder connections and the workspace defaults do not leak in.
    const loaded = await loadVaultConfig(mac2, "personal");
    expect(loaded.storage?.contentRoot).toBe(path.resolve(destination));
    expect(loaded.validation.commands).toEqual([]);
    expect(loaded.sourceConnections).toEqual([]);
    expect((await externalKnowledgeBaseIds(mac2)).sort()).toEqual(["personal", "personal-2"]);

    // Opening the same folder again changes nothing.
    const opened = await readFile(configPath, "utf8");
    await expect(openExistingKnowledgeBase(mac2, destination)).resolves.toEqual({ opened: [], knowledgeBaseId: "personal" });
    expect(await readFile(configPath, "utf8")).toBe(opened);
  });

  it("replaces a never-used local library that owns the same id and refuses one with content", async () => {
    const { mac2, destination, configPath } = await sharedFolder();
    await writeFile(configPath, `version: 3
defaultKnowledgeBase: personal
knowledgeBases:
  demo:
    name: Anonymous Demo
    paths:
      wiki: app/demo/wiki
      sources: app/demo/sources
  personal:
    name: 我的 The Way Here
    paths:
      wiki: app/personal/wiki
      sources: app/personal/sources
`);
    await mkdir(path.join(mac2, "app/personal/wiki"), { recursive: true });
    await mkdir(path.join(mac2, "app/personal/sources"), { recursive: true });
    await writeFile(path.join(mac2, "app/personal/.DS_Store"), "finder");
    const plan = await planExistingKnowledgeBase(mac2, destination);
    expect(plan.knowledgeBases.map(({ id, action }) => [id, action])).toEqual([["personal", "replaces-empty"], ["personal-2", "open"]]);
    await openExistingKnowledgeBase(mac2, destination);
    expect((await loadVaultConfig(mac2, "personal")).name).toBe("我的生活");
    // The empty folders are left alone; nothing in the shared folder is written.
    await expect(access(path.join(mac2, "app/personal/.DS_Store"))).resolves.toBeUndefined();

    const other = await sharedFolder();
    await writeFile(path.join(other.mac2, "the-way-here.config.yaml"), `version: 3
defaultKnowledgeBase: personal
knowledgeBases:
  personal:
    name: 我的 The Way Here
    paths:
      wiki: app/personal/wiki
      sources: app/personal/sources
`);
    await mkdir(path.join(other.mac2, "app/personal/wiki"), { recursive: true });
    await writeFile(path.join(other.mac2, "app/personal/wiki/draft.md"), "# 草稿\n");
    const before = await readFile(other.configPath, "utf8");
    await expect(openExistingKnowledgeBase(other.mac2, other.destination)).rejects.toMatchObject({
      statusCode: 409, message: "这台 Mac 上已经有一个使用相同标识的知识库「我的 The Way Here」。请先删除它，再打开这个文件夹。",
    });
    expect(await readFile(other.configPath, "utf8")).toBe(before);
  });

  it("refuses plain folders, folders inside the workspace and content that is not synced yet", async () => {
    const { mac2, destination } = await sharedFolder();
    const plain = await mkdtemp(path.join(os.tmpdir(), "the-way-here-plain-")); temporaryRoots.push(plain);
    await expect(planExistingKnowledgeBase(mac2, plain)).rejects.toMatchObject({ statusCode: 400, message: "这个文件夹不是 The Way Here 放入的知识库位置" });
    await expect(planExistingKnowledgeBase(mac2, path.join(mac2, "inside"))).rejects.toMatchObject({ statusCode: 400, message: "存储位置不能位于工作区内或包含工作区" });
    await rm(path.join(destination, "app/personal/sources"), { recursive: true });
    await expect(planExistingKnowledgeBase(mac2, destination)).rejects.toMatchObject({ statusCode: 409, message: "知识库「我的生活」的内容还没有同步到这台 Mac，请等同步完成后重试" });
  });

  it("puts the registry back when the carried settings cannot be used here", async () => {
    const { mac2, destination, configPath } = await sharedFolder();
    const before = await readFile(configPath, "utf8");
    const file = path.join(destination, CONTENT_MANIFEST_NAME);
    const manifest = JSON.parse(await readFile(file, "utf8"));
    manifest.knowledgeBases.personal.validation = { commands: "not-a-list" };
    await writeFile(file, JSON.stringify(manifest));
    await expect(openExistingKnowledgeBase(mac2, destination)).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining("文件夹里的知识库配置在这台 Mac 上无法使用") });
    expect(await readFile(configPath, "utf8")).toBe(before);
  });

  it("only forgets a library stored outside the workspace and keeps its files", async () => {
    const { mac2, destination } = await sharedFolder();
    await openExistingKnowledgeBase(mac2, destination);
    const entry = path.join(destination, "app/personal/wiki/00.md");
    await expect(deletePersonalKnowledgeBase(mac2, "personal")).resolves.toEqual({ id: "personal", name: "我的生活", fallbackId: "personal-2", filesKept: true });
    const config = YAML.parse(await readFile(path.join(mac2, "the-way-here.config.yaml"), "utf8"));
    expect(config.knowledgeBases.personal).toBeUndefined();
    expect(config.defaultKnowledgeBase).toBe("personal-2");
    // The folder still holds the library and the manifest the other Mac relies on.
    expect(await readFile(entry, "utf8")).toBe("# 入口\n");
    await expect(access(path.join(destination, CONTENT_MANIFEST_NAME))).resolves.toBeUndefined();
  });
});

describe("libraries the iPhone left in the shared location", () => {
  /** A library the iPhone created: its own folder under `Documents`, one entry, no device-only fields. */
  async function iphoneLibrary(documents: string, id: string, name: string) {
    const destination = path.join(documents, name);
    await mkdir(path.join(destination, `app/${id}/wiki`), { recursive: true });
    await mkdir(path.join(destination, `app/${id}/sources`), { recursive: true });
    await writeFile(path.join(destination, CONTENT_MANIFEST_NAME), `{"formatVersion":1,"defaultKnowledgeBase":"${id}","knowledgeBases":{"${id}":{"name":"${name}","paths":{"wiki":"app/${id}/wiki","sources":"app/${id}/sources"}}}}`);
    return destination;
  }
  /** This Mac, knowing only the demo library, next to the `Documents` folder of the iPhone's container. */
  async function macAndDocuments() {
    const mac = await mkdtemp(path.join(os.tmpdir(), "the-way-here-mac-")); temporaryRoots.push(mac);
    const documents = await mkdtemp(path.join(os.tmpdir(), "the-way-here-iphone-documents-")); temporaryRoots.push(documents);
    await writeFile(path.join(mac, "the-way-here.config.yaml"), `version: 3
defaultKnowledgeBase: demo
knowledgeBases:
  demo:
    name: Anonymous Demo
    paths:
      wiki: app/demo/wiki
      sources: app/demo/sources
`, "utf8");
    return { mac, documents };
  }

  it("lists each library the iPhone created with its id, name and folder, by name", async () => {
    const { mac, documents } = await macAndDocuments();
    const work = await iphoneLibrary(documents, "iphone-0f1e2d3c", "Work notes");
    const journal = await iphoneLibrary(documents, "iphone-1a2b3c4d", "Journal");
    await expect(listSharedLocationKnowledgeBases(mac, documents)).resolves.toEqual([
      { id: "iphone-1a2b3c4d", name: "Journal", destination: journal },
      { id: "iphone-0f1e2d3c", name: "Work notes", destination: work },
    ]);
  });

  it("leaves out a library this Mac has opened from the shared location", async () => {
    const { mac, documents } = await macAndDocuments();
    const opened = await iphoneLibrary(documents, "iphone-1a2b3c4d", "我的生活");
    const second = await iphoneLibrary(documents, "iphone-2b3c4d5e", "第二个");
    await expect(listSharedLocationKnowledgeBases(mac, documents)).resolves.toHaveLength(2);
    await openExistingKnowledgeBase(mac, opened);
    await expect(listSharedLocationKnowledgeBases(mac, documents)).resolves.toEqual([{ id: "iphone-2b3c4d5e", name: "第二个", destination: second }]);
  });

  it("skips folders without a usable manifest without hiding the library beside them", async () => {
    const { mac, documents } = await macAndDocuments();
    const destination = await iphoneLibrary(documents, "iphone-1a2b3c4d", "我的生活");
    await mkdir(path.join(documents, "Notes"));
    await writeFile(path.join(documents, "Notes", "draft.md"), "# 不是知识库\n");
    await mkdir(path.join(documents, "Broken"));
    await writeFile(path.join(documents, "Broken", CONTENT_MANIFEST_NAME), "{ not json");
    await writeFile(path.join(documents, ".DS_Store"), "finder");
    await expect(listSharedLocationKnowledgeBases(mac, documents)).resolves.toEqual([{ id: "iphone-1a2b3c4d", name: "我的生活", destination }]);
  });

  it("finds nothing where the shared location does not exist", async () => {
    const { mac, documents } = await macAndDocuments();
    await expect(listSharedLocationKnowledgeBases(mac, path.join(documents, "absent"))).resolves.toEqual([]);
  });

  it("plans to open the library the iPhone created once both of its folders are here", async () => {
    const { mac, documents } = await macAndDocuments();
    const destination = await iphoneLibrary(documents, "iphone-1a2b3c4d", "我的生活");
    await expect(planExistingKnowledgeBase(mac, destination)).resolves.toEqual({
      destination,
      updatedAt: "",
      defaultKnowledgeBase: "iphone-1a2b3c4d",
      knowledgeBases: [{ id: "iphone-1a2b3c4d", name: "我的生活", wiki: "app/iphone-1a2b3c4d/wiki", sources: "app/iphone-1a2b3c4d/sources", action: "open" }],
    });
    // A library still downloading is refused rather than opened half empty.
    await rm(path.join(destination, "app/iphone-1a2b3c4d/sources"), { recursive: true });
    await expect(planExistingKnowledgeBase(mac, destination)).rejects.toMatchObject({ statusCode: 409, message: "知识库「我的生活」的内容还没有同步到这台 Mac，请等同步完成后重试" });
  });

  it("leaves the manifest the iPhone wrote untouched when this Mac opens its library", async () => {
    const { mac, documents } = await macAndDocuments();
    const destination = await iphoneLibrary(documents, "iphone-1a2b3c4d", "我的生活");
    const written = await readFile(path.join(destination, CONTENT_MANIFEST_NAME), "utf8");
    await openExistingKnowledgeBase(mac, destination);
    await expect(writeContentManifest(mac, destination)).resolves.toBe(false);
    expect(await readFile(path.join(destination, CONTENT_MANIFEST_NAME), "utf8")).toBe(written);
  });

  it("rewrites that manifest only once this Mac renames the library", async () => {
    const { mac, documents } = await macAndDocuments();
    const destination = await iphoneLibrary(documents, "iphone-1a2b3c4d", "我的生活");
    await openExistingKnowledgeBase(mac, destination);
    await renamePersonalKnowledgeBase(mac, "iphone-1a2b3c4d", "新名字");
    await expect(writeContentManifest(mac, destination)).resolves.toBe(true);
    const manifest = JSON.parse(await readFile(path.join(destination, CONTENT_MANIFEST_NAME), "utf8"));
    expect(manifest.knowledgeBases["iphone-1a2b3c4d"]).toEqual({ name: "新名字", paths: { wiki: "app/iphone-1a2b3c4d/wiki", sources: "app/iphone-1a2b3c4d/sources" } });
    expect(manifest.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});
