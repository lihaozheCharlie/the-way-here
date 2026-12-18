import Fastify from "fastify";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerKnowledgeBaseRoutes } from "./knowledge-base-routes.js";

const cleanup: Array<() => Promise<void>> = [];
const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
const onPlatform = (name: string) => Object.defineProperty(process, "platform", { value: name });
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
  vi.restoreAllMocks();
  Object.defineProperty(process, "platform", platform);
});

describe("libraries in the iPhone shared location", () => {
  /** This Mac, served over HTTP, for a person whose home folder and registry are temporary ones. */
  async function served() {
    const home = await mkdtemp(path.join(os.tmpdir(), "twh-shared-home-")); cleanup.push(() => rm(home, { recursive: true, force: true }));
    vi.spyOn(os, "homedir").mockReturnValue(home);
    const mac = await mkdtemp(path.join(os.tmpdir(), "twh-shared-mac-")); cleanup.push(() => rm(mac, { recursive: true, force: true }));
    await writeFile(path.join(mac, "the-way-here.config.yaml"), "version: 3\nknowledgeBases:\n  demo: {}\n");
    const app = Fastify();
    registerKnowledgeBaseRoutes(app, { vaultRoot: mac } as never, { runtimeCatalog: async () => [], agentAvailable: async () => false, hasActiveKnowledgeBaseRun: async () => false });
    cleanup.push(() => app.close());
    return { app, documents: path.join(home, "Library", "Mobile Documents", "iCloud~com~thewayhere~shared", "Documents") };
  }
  /** What the iPhone leaves for a library it created: one folder in `Documents`, one entry, both content folders. */
  async function iphoneLibrary(documents: string) {
    const destination = path.join(documents, "我的生活");
    for (const folder of ["wiki", "sources"]) await mkdir(path.join(destination, `app/iphone-1a2b3c4d/${folder}`), { recursive: true });
    await writeFile(path.join(destination, ".the-way-here.json"), '{"formatVersion":1,"defaultKnowledgeBase":"iphone-1a2b3c4d","knowledgeBases":{"iphone-1a2b3c4d":{"name":"我的生活","paths":{"wiki":"app/iphone-1a2b3c4d/wiki","sources":"app/iphone-1a2b3c4d/sources"}}}}');
    return destination;
  }
  const list = async (app: ReturnType<typeof Fastify>) => (await app.inject({ url: "/api/storage/shared-libraries" })).json();

  it("answers with the libraries in the Documents folder of the iPhone's container", async () => {
    onPlatform("darwin");
    const { app, documents } = await served();
    const destination = await iphoneLibrary(documents);
    expect(await list(app)).toEqual({ libraries: [{ id: "iphone-1a2b3c4d", name: "我的生活", destination }] });
  });

  it("answers with no libraries where the container is missing or the system is not macOS", async () => {
    onPlatform("darwin");
    expect(await list((await served()).app)).toEqual({ libraries: [] });
    onPlatform("linux");
    const { app, documents } = await served();
    await iphoneLibrary(documents);
    expect(await list(app)).toEqual({ libraries: [] });
  });
});
