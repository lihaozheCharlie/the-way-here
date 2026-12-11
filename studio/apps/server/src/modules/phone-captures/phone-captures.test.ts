import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WikiRun } from "@the-way-here/shared";
import { KnowledgeRuntime } from "../../runtime/knowledge-runtime.js";
import { PhoneCaptures, isPhoneCapture } from "../../runtime/phone-captures.js";
import { registerPhoneCaptureRoutes } from "../../routes/phone-capture-routes.js";
import { ImportStore } from "../imports/import-store.js";
import type { StartRunInput } from "../../services/run-request.js";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of cleanup.splice(0)) await close(); });
/** Lets a pass believe the sync burst has settled without waiting for it. */
async function settled(run: () => Promise<unknown>) {
  vi.useFakeTimers({ toFake: ["Date"] });
  try { vi.setSystemTime(Date.now() + 16_000); await run(); } finally { vi.useRealTimers(); }
}
async function fixture(autoBuild: boolean | undefined = undefined) {
  const temp = await realpath(await mkdtemp(path.join(os.tmpdir(), "twh-phone-")));
  const root = path.join(temp, "workspace"), sources = path.join(root, "app/one/sources");
  await mkdir(sources, { recursive: true });
  await writeFile(path.join(root, "the-way-here.config.yaml"), `version: 3\ndefaultKnowledgeBase: one\nknowledgeBases:\n  one:\n${autoBuild === undefined ? "" : `    phoneCaptureAutoBuild: ${autoBuild}\n`}    paths: {wiki: app/one/wiki, sources: app/one/sources}\n`);
  const knowledge = await KnowledgeRuntime.create(root, "one");
  const runMap = new Map<string, WikiRun>();
  let active = false;
  const runs = {
    list: vi.fn(async () => [...runMap.values()]),
    hasActiveKnowledgeBaseRun: vi.fn(async () => active),
    startInternal: vi.fn(async (input: StartRunInput) => {
      const run = { ...input, id: `run-${runMap.size}`, status: "running", knowledgeBaseId: "one", configSnapshot: knowledge.index.config, changes: [], events: [], approvals: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } as unknown as WikiRun;
      runMap.set(run.id, run); active = true; return run;
    }),
  };
  const captures = new PhoneCaptures(knowledge, runs);
  const app = Fastify(); registerPhoneCaptureRoutes(app, knowledge, captures);
  cleanup.push(async () => { await app.close(); await rm(temp, { recursive: true, force: true }); });
  /** What iCloud does: the file appears, then the library reindexes and the next pass finds it. */
  const arrive = async (...names: string[]) => {
    for (const name of names) await writeFile(path.join(sources, name), `# 2026-12-11 原文\n\n${name} 的正文，足够长的一段生活记录，用来通过导入登记。`);
    await knowledge.index.rebuild();
  };
  /** The import history as the records list shows it, with every build accounted for. */
  const history = async () => (await new ImportStore(knowledge).list([...runMap.values()])).flatMap((batch) => batch.files.map((file) => ({ ...file, batch: batch.id })));
  const finish = async (status: "completed" | "failed") => {
    for (const [id, run] of runMap) runMap.set(id, { ...run, status, updatedAt: new Date().toISOString() });
    active = false;
  };
  const restart = async () => { await captures.close(); const next = new PhoneCaptures(knowledge, runs); cleanup.push(() => next.close()); return next; };
  return { root, sources, knowledge, runs, runMap, captures, app, arrive, history, finish, restart, owns: (value: boolean) => { active = value; } };
}

describe("records the iPhone saves", () => {
  it("are recognised by name alone, the same name the phone gives them", () => {
    expect(isPhoneCapture("随手记/原文 2026-12-11 iPhone-ab12cd34.md")).toBe(true);
    expect(isPhoneCapture("日记/2026/原文 2026-02-28 iPhone-00000000.md")).toBe(true);
    // The Mac's own originals, copies a sync service left behind, and anything else stay out.
    for (const name of ["随手记/原文 2026-12-11 ab12cd34.md", "原文 2026-12-11 iPhone-XYZ.md", "原文 2026-12-11 iPhone-ab12cd34.conflicted copy-iPhone-c.md", "日记 2026-12-11 iPhone-ab12cd34.md", "原文 2026-12-11 iPhone-ab12cd34.txt", "原文 2026-13-11 iPhone-ab12cd34.md"]) expect(isPhoneCapture(name), name).toBe(false);
  });

  it("are registered and built together once the sync burst has settled", async () => {
    const f = await fixture();
    await f.arrive("原文 2026-12-11 iPhone-0a1b2c3d.md", "2026-12-11.md");
    await f.captures.rescan();
    // A record written on this Mac is left exactly as it was.
    expect((await f.history()).map((file) => file.storedPath)).toEqual(["app/one/sources/原文 2026-12-11 iPhone-0a1b2c3d.md"]);
    expect(await readFile(path.join(f.sources, "2026-12-11.md"), "utf8")).toContain("2026-12-11.md 的正文");
    expect(f.runs.startInternal).not.toHaveBeenCalled();
    // A second record arrives while the first is still settling.
    await f.arrive("原文 2026-12-11 iPhone-11121314.md");
    await f.captures.rescan();
    expect(f.runs.startInternal).not.toHaveBeenCalled();
    await settled(() => f.captures.rescan());
    expect(f.runs.startInternal).toHaveBeenCalledTimes(1);
    const input = f.runs.startInternal.mock.calls[0]![0];
    expect(input).toMatchObject({ knowledgeBaseId: "one", mode: "write" });
    expect(input.sourceContext).toMatchObject({ flow: "direct", operation: "build", importId: (await f.history()).find((file) => file.storedPath.endsWith("iPhone-0a1b2c3d.md"))!.batch });
    expect(input.sourceContext?.storedPaths).toEqual(["app/one/sources/原文 2026-12-11 iPhone-0a1b2c3d.md", "app/one/sources/原文 2026-12-11 iPhone-11121314.md"]);
    expect(input.prompt).toContain("这些记录由 iPhone 保存并经 iCloud 同步而来");
  });

  it("leave the library alone while another task owns it, then continue with what arrived meanwhile", async () => {
    const f = await fixture();
    f.owns(true);
    await f.arrive("原文 2026-12-11 iPhone-0a1b2c3d.md");
    await f.captures.rescan();
    expect(await f.history()).toHaveLength(0);
    f.owns(false);
    await f.captures.rescan();
    expect(await f.history()).toHaveLength(1);
    expect(f.runs.startInternal).not.toHaveBeenCalled();
    await settled(() => f.captures.rescan());
    expect(f.runs.startInternal).toHaveBeenCalledTimes(1);
    await f.arrive("原文 2026-12-12 iPhone-22232425.md");
    await settled(() => f.captures.rescan());
    expect(f.runs.startInternal).toHaveBeenCalledTimes(1);
    await f.finish("completed");
    await f.captures.rescan();
    await settled(() => f.captures.rescan());
    expect(f.runs.startInternal).toHaveBeenCalledTimes(2);
    expect(f.runs.startInternal.mock.calls[1]![0].sourceContext?.storedPaths).toEqual(["app/one/sources/原文 2026-12-12 iPhone-22232425.md"]);
    expect((await f.history()).find((file) => file.storedPath.endsWith("0a1b2c3d.md"))).toMatchObject({ buildStatus: "built", buildRunId: "run-0" });
  });

  it("are not built twice when the build fails, not even after a restart", async () => {
    const f = await fixture();
    await f.arrive("原文 2026-12-11 iPhone-0a1b2c3d.md");
    await f.captures.rescan();
    await settled(() => f.captures.rescan());
    expect(f.runs.startInternal).toHaveBeenCalledTimes(1);
    await f.finish("failed");
    const again = await f.restart();
    await settled(() => again.rescan());
    expect(f.runs.startInternal).toHaveBeenCalledTimes(1);
    // It is back among the records waiting for a build, for the person to retry.
    expect((await f.history())[0]).toMatchObject({ buildStatus: "ready", buildRunId: "run-0" });
  });

  it("are registered but left alone while the switch is off, and a restart registers nothing twice", async () => {
    const f = await fixture(false);
    await f.arrive("原文 2026-12-11 iPhone-0a1b2c3d.md");
    await f.captures.rescan();
    expect(await f.history()).toHaveLength(1);
    expect((await f.app.inject({ method: "GET", url: "/api/phone-captures" })).json()).toMatchObject({ autoBuild: false, waiting: 1 });
    const again = await f.restart();
    await settled(() => again.rescan());
    expect(await f.history()).toHaveLength(1);
    expect(f.runs.startInternal).not.toHaveBeenCalled();
    // Only an explicit choice reaches the configuration file; an absent key already means “on”.
    const turnedOn = await f.app.inject({ method: "PUT", url: "/api/phone-captures", payload: { knowledgeBaseId: "one", autoBuild: true } });
    expect(turnedOn.statusCode).toBe(200);
    expect(turnedOn.json()).toMatchObject({ autoBuild: true, waiting: 1 });
    expect(await readFile(path.join(f.root, "the-way-here.config.yaml"), "utf8")).toContain("phoneCaptureAutoBuild: true");
    await settled(() => again.rescan());
    expect(f.runs.startInternal).toHaveBeenCalledTimes(1);
  });

  it("keep the default when no choice was ever made, and refuse other libraries and non-choices", async () => {
    const f = await fixture();
    expect(await readFile(path.join(f.root, "the-way-here.config.yaml"), "utf8")).not.toContain("phoneCaptureAutoBuild");
    expect((await f.app.inject({ method: "GET", url: "/api/phone-captures" })).json()).toMatchObject({ autoBuild: true, waiting: 0 });
    expect((await f.app.inject({ method: "PUT", url: "/api/phone-captures", payload: { knowledgeBaseId: "two", autoBuild: true } })).statusCode).toBe(409);
    expect((await f.app.inject({ method: "PUT", url: "/api/phone-captures", payload: { knowledgeBaseId: "one", autoBuild: "no" } })).statusCode).toBe(400);
    expect(await readFile(path.join(f.root, "the-way-here.config.yaml"), "utf8")).not.toContain("phoneCaptureAutoBuild");
  });

  it("leave an idle library alone after a first pass that looks for what an earlier session left", async () => {
    const f = await fixture();
    await f.arrive("2026-12-11.md");
    await f.captures.rescan();
    expect(f.runs.hasActiveKnowledgeBaseRun).toHaveBeenCalledTimes(1);
    expect(f.runs.list).toHaveBeenCalledTimes(1);
    await f.captures.rescan(); await f.captures.rescan();
    // Later passes read neither the runs nor the import history from disk.
    expect(f.runs.hasActiveKnowledgeBaseRun).toHaveBeenCalledTimes(1);
    expect(f.runs.list).toHaveBeenCalledTimes(1);
  });
});
