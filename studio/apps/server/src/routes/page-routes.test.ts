import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { expect, it } from "vitest";
import { KnowledgeRuntime } from "../runtime/knowledge-runtime.js";
import { registerPageRoutes } from "./page-routes.js";

it("opens and saves a page whose ID contains a percent sign without decoding it twice", async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "twh-page-percent-")));
  let knowledge: KnowledgeRuntime | undefined;
  const app = Fastify();
  try {
    await writeFile(path.join(root, "the-way-here.config.yaml"), `version: 3\ndefaultKnowledgeBase: first\nknowledgeBases:\n  first:\n    paths: {wiki: vault/first/wiki, sources: vault/first/sources}\n`);
    const sources = path.join(root, "vault/first/sources");
    await mkdir(sources, { recursive: true });
    const files: Record<string, string> = { "100%.md": "# 100%\n\n进度百分之百。", "signal%41.md": "# signal%41\n\n文件名带百分号。", "signalA.md": "# signalA\n\n另一份文件。" };
    for (const [name, markdown] of Object.entries(files)) await writeFile(path.join(sources, name), markdown);
    knowledge = await KnowledgeRuntime.create(root, "first");
    registerPageRoutes(app, knowledge, async () => false);
    const url = (file: string) => `/api/pages/${knowledge!.index.list({ sources: true }).find((page) => page.relativePath === `vault/first/sources/${file}`)!.id.split("/").map(encodeURIComponent).join("/")}`;
    for (const file of ["100%.md", "signal%41.md"]) {
      const opened = await app.inject(url(file));
      expect(opened.statusCode, file).toBe(200);
      expect(opened.json().relativePath, file).toBe(`vault/first/sources/${file}`);
    }
    const saved = await app.inject({ method: "PUT", url: url("signal%41.md"), payload: { markdown: "# signal%41\n\n改过的正文。" } });
    expect(saved.statusCode).toBe(200);
    expect(await readFile(path.join(sources, "signal%41.md"), "utf8")).toBe("# signal%41\n\n改过的正文。");
    expect(await readFile(path.join(sources, "signalA.md"), "utf8")).toBe(files["signalA.md"]);
    expect((await app.inject("/api/pages/" + encodeURIComponent("sources/missing%41"))).statusCode).toBe(404);
  } finally {
    await app.close(); await knowledge?.close(); await rm(root, { recursive: true, force: true });
  }
});
