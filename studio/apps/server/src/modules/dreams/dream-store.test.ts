import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { dreamDigest, DreamStore, transientFiles, type StoredDream } from "./dream-store.js";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of cleanup.splice(0)) await close(); });

async function temporary(prefix: string) {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  return root;
}

/** A workspace whose `personal` library lives in `app/personal`. */
async function fixture() {
  const root = await temporary("twh-dream-store-");
  await writeFile(path.join(root, "the-way-here.config.yaml"), `version: 3
defaultKnowledgeBase: personal
knowledgeBases:
  personal:
    name: Personal
    paths:
      wiki: app/personal/wiki
      sources: app/personal/sources
`);
  await mkdir(path.join(root, "app/personal/wiki"), { recursive: true });
  await mkdir(path.join(root, "app/personal/sources"), { recursive: true });
  return root;
}

const runId = "0f0e0d0c-0b0a-0908-0706-050403020100";
const otherId = "11111111-2222-3333-4444-555555555555";
const stored = (id: string, status: string, title: string): StoredDream => ({
  version: 1,
  fingerprint: "f",
  effort: "medium",
  config: { knowledgeBaseId: "personal" } as StoredDream["config"],
  run: { id, knowledgeBaseId: "personal", status, title, createdAt: "2026-12-01T00:00:00.000Z" } as StoredDream["run"],
});

describe("dream store", () => {
  it("keeps work on this device and publishes only finished dreams into the content", async () => {
    const root = await fixture();
    const device = new DreamStore(root, await temporary("twh-dream-store-work-"));
    const other = new DreamStore(root, await temporary("twh-dream-store-work-"));
    const library = path.join(root, "app/personal/dreams");

    await device.save(stored(runId, "running", "进行中"));
    await device.write("personal", runId, "inputs.json", "frozen");
    expect((await device.list("personal")).map(state => state.run.status)).toEqual(["running"]);
    expect((await other.list("personal"))).toEqual([]);
    await expect(readdir(library)).rejects.toMatchObject({ code: "ENOENT" });

    await device.writeJson("personal", runId, "plan.json", { result: { title: "规划" } });
    await device.write("personal", runId, "decision-evidence.json", "evidence");
    await device.save({ ...stored(runId, "ready", "完成"), run: { ...stored(runId, "ready", "完成").run, report: { summary: "s" } as never } });

    // Frozen evidence is device-only; the archive and its kept steps travel.
    expect((await readdir(path.join(library, runId))).sort()).toEqual(["plan.json", "state.json"]);
    expect((await readdir(path.join(library))).includes("collection.json")).toBe(false);

    const seen = await other.list("personal");
    expect(seen.map(state => [state.run.id, state.run.title])).toEqual([[runId, "完成"]]);
    expect((await other.load("personal", runId))?.run.report).toEqual({ summary: "s" });
    expect(await other.hasWork("personal", runId)).toBe(false);
    expect(await device.hasWork("personal", runId)).toBe(true);

    // The device that ran it still reads its own copy first.
    expect((await device.list("personal")).map(state => state.run.id)).toEqual([runId]);
  });

  it("lets a collection in the content carry favourites and deletions to every device", async () => {
    const root = await fixture();
    const device = new DreamStore(root, await temporary("twh-dream-store-work-"));
    const other = new DreamStore(root, await temporary("twh-dream-store-work-"));
    await device.save(stored(runId, "ready", "完成"));
    await device.saveCollection("personal", { descriptions: {}, discovered: [], favorites: [runId], insights: [] });
    expect((await other.collection("personal")).favorites).toEqual([runId]);

    // Deleting on the other device: a tombstone in the collection, then the files there.
    await other.saveCollection("personal", { descriptions: {}, discovered: [], favorites: [], insights: [], deletedRuns: [runId] });
    await other.removeRunFiles("personal", runId);
    expect(await other.load("personal", runId)).toBeUndefined();
    expect((await device.list("personal"))).toEqual([]);
    // The first device honours the tombstone by dropping its own copies.
    await device.removeRunFiles("personal", runId);
    await expect(readdir(path.join(root, "app/personal/dreams", runId))).rejects.toMatchObject({ code: "ENOENT" });
    expect(await device.hasWork("personal", runId)).toBe(false);
  });

  it("moves what an older version kept in app state into the content", async () => {
    const root = await fixture();
    const state = await temporary("twh-dream-store-legacy-");
    const legacyLibrary = path.join(state, "dreams", dreamDigest("personal"));
    await mkdir(path.join(legacyLibrary, runId), { recursive: true });
    await mkdir(path.join(legacyLibrary, otherId), { recursive: true });
    await writeFile(path.join(legacyLibrary, "collection.json"), JSON.stringify({ descriptions: { a: { title: "t" } }, discovered: [], favorites: [runId], insights: [] }));
    await writeFile(path.join(legacyLibrary, runId, "state.json"), JSON.stringify(stored(runId, "ready", "完成")));
    await writeFile(path.join(legacyLibrary, runId, "plan.json"), JSON.stringify({ result: 1 }));
    for (const name of transientFiles) await writeFile(path.join(legacyLibrary, runId, name), "x");
    await writeFile(path.join(legacyLibrary, otherId, "state.json"), JSON.stringify(stored(otherId, "failed", "失败")));
    const store = new DreamStore(root, state);

    await store.migrateLibrary("personal");
    const library = path.join(root, "app/personal/dreams");
    expect(JSON.parse(await readFile(path.join(library, "collection.json"), "utf8")).favorites).toEqual([runId]);
    expect((await readdir(path.join(library))).sort()).toEqual([runId, "collection.json"]);
    expect((await readdir(path.join(library, runId))).sort()).toEqual(["plan.json", "state.json"]);
    // A failed run stays where the device can resume it; the old files remain as recovery copies.
    expect((await readdir(path.join(legacyLibrary, runId))).sort()).toEqual(["plan.json", "state.json", ...transientFiles].sort());

    const other = new DreamStore(root, await temporary("twh-dream-store-work-"));
    expect((await other.list("personal")).map(state => state.run.id)).toEqual([runId]);
    expect((await store.list("personal")).map(state => state.run.status).sort()).toEqual(["failed", "ready"]);
    // Repeating the migration changes nothing.
    await store.migrateLibrary("personal");
    expect((await readdir(path.join(library))).sort()).toEqual([runId, "collection.json"]);
  });

  it("forgets only this device's work when a library is removed from the registry", async () => {
    const root = await fixture();
    const state = await temporary("twh-dream-store-work-");
    const store = new DreamStore(root, state);
    await store.save(stored(runId, "ready", "完成"));
    await store.removeLibrary("personal");
    expect(await store.hasWork("personal", runId)).toBe(false);
    expect((await store.list("personal")).map(state => state.run.id)).toEqual([runId]);
    await writeFile(path.join(root, "the-way-here.config.yaml"), "version: 3\nknowledgeBases: {}\n");
    expect(await store.list("personal")).toEqual([]);
    expect(await store.load("personal", runId)).toBeUndefined();
  });
});
