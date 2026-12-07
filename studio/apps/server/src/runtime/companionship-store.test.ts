import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { stateRootForVault } from "@the-way-here/run-manager";
import { CompanionshipStore } from "./companionship-store.js";
it("isolates anonymous spaces and persists history through run deletion", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "companion-demo-"));
  const state = stateRootForVault(root);
  try {
    const runDir = path.join(state, "runs", "demo-run");
    await mkdir(runDir, { recursive:true });
    await writeFile(path.join(runDir, "run.json"), JSON.stringify({id:"demo-run", knowledgeBaseId:"demo", createdAt:"2026-01-01T00:00:00.000Z", status:"completed", mode:"read", events:[], changes:[], approvals:[]}));
    const store = new CompanionshipStore(root, () => new Date("2026-09-22T00:00:00.000Z"));
    expect(await store.startedAt("demo")).toBe("2026-01-01T00:00:00.000Z");
    expect(await Promise.all([store.startedAt("new-space"), store.startedAt("new-space")])).toEqual(["2026-09-22T00:00:00.000Z", "2026-09-22T00:00:00.000Z"]);
    await rm(runDir, {recursive:true});
    expect(await new CompanionshipStore(root).startedAt("demo")).toBe("2026-01-01T00:00:00.000Z");
  } finally { await rm(root, {recursive:true, force:true}); await rm(state, {recursive:true, force:true}); }
});

it("keeps the date with the content so every device opening the folder counts the same days", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "companion-content-"));
  const state = stateRootForVault(root);
  try {
    await writeFile(path.join(root, "the-way-here.config.yaml"), `version: 3
defaultKnowledgeBase: personal
knowledgeBases:
  personal:
    name: Personal
    paths:
      wiki: app/personal/wiki
      sources: app/personal/sources
  demo:
    name: Demo
    paths:
      wiki: app/demo/wiki
      sources: app/demo/sources
`);
    // An older version stored the date in app state.
    const legacy = path.join(state, "companionship", `${createHash("sha256").update("personal").digest("hex")}.json`);
    await mkdir(path.dirname(legacy), { recursive: true });
    await writeFile(legacy, JSON.stringify({ startedAt: "2026-02-03T08:00:00.000Z" }));
    expect(await new CompanionshipStore(root).startedAt("personal")).toBe("2026-02-03T08:00:00.000Z");
    const file = path.join(root, "app/personal/.the-way-here/companionship.json");
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({ startedAt: "2026-02-03T08:00:00.000Z" });
    expect(JSON.parse(await readFile(legacy, "utf8"))).toEqual({ startedAt: "2026-02-03T08:00:00.000Z" });

    // Another device has no local history: it reads the date the folder carries.
    await rm(legacy);
    expect(await new CompanionshipStore(root).startedAt("personal")).toBe("2026-02-03T08:00:00.000Z");
    // A library without a date starts from its earliest run, or from now when it has none.
    expect(await new CompanionshipStore(root, () => new Date("2026-09-22T00:00:00.000Z")).startedAt("demo")).toBe("2026-09-22T00:00:00.000Z");
    expect(JSON.parse(await readFile(path.join(root, "app/demo/.the-way-here/companionship.json"), "utf8"))).toEqual({ startedAt: "2026-09-22T00:00:00.000Z" });
  } finally { await rm(root, { recursive: true, force: true }); await rm(state, { recursive: true, force: true }); }
});
