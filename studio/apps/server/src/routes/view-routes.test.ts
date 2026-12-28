import { mkdtemp, realpath, mkdir, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { expect, it } from "vitest";
import { KnowledgeRuntime } from "../runtime/knowledge-runtime.js";
import { registerViewRoutes } from "./view-routes.js";

it("keeps photo person suggestions bound to their requested library after an active-library switch", async () => {
  const root=await realpath(await mkdtemp(path.join(os.tmpdir(),"twh-photo-people-scope-")));
  let knowledge: KnowledgeRuntime | undefined;
  const app=Fastify();
  try {
    await writeFile(path.join(root,"the-way-here.config.yaml"), `version: 3\ndefaultKnowledgeBase: first\nknowledgeBases:\n  first:\n    name: First\n    paths:\n      wiki: vault/first/wiki\n      sources: vault/first/sources\n  second:\n    name: Second\n    paths:\n      wiki: vault/second/wiki\n      sources: vault/second/sources\n`);
    for(const [id,name] of [["first","匿名甲"],["second","匿名乙"]]) {
      const folder=path.join(root,`vault/${id}/wiki/07 实体/人物`);
      await mkdir(folder,{recursive:true});
      await writeFile(path.join(folder,`${name}.md`),`---\ntype: entity\n---\n# ${name}\n\n匿名人物资料。`);
    }
    knowledge=await KnowledgeRuntime.create(root,"first");
    registerViewRoutes(app,knowledge);
    await knowledge.activate("second");
    const requested=await app.inject("/api/views/relationships?knowledgeBaseId=first");
    expect(requested.statusCode).toBe(200);
    expect(requested.body).toContain("匿名甲");
    expect(requested.body).not.toContain("匿名乙");
    const active=await app.inject("/api/views/relationships");
    expect(active.body).toContain("匿名乙");
    expect((await app.inject("/api/views/relationships?knowledgeBaseId=missing")).statusCode).toBe(400);
  } finally {
    await app.close(); await knowledge?.close(); await rm(root,{recursive:true,force:true});
  }
});

it("expands the requested state signal even when its name contains a percent sign", async () => {
  const root=await realpath(await mkdtemp(path.join(os.tmpdir(),"twh-focus-percent-")));
  let knowledge: KnowledgeRuntime | undefined;
  const app=Fastify();
  try {
    await writeFile(path.join(root,"the-way-here.config.yaml"),`version: 3\ndefaultKnowledgeBase: first\nknowledgeBases:\n  first:\n    paths: {wiki: vault/first/wiki, sources: vault/first/sources}\n`);
    const state=path.join(root,"vault/first/wiki/11 状态追踪");
    await mkdir(state,{recursive:true});
    await writeFile(path.join(state,"状态追踪总览.md"),"# 状态追踪总览\n\n## 当前追踪面板\n\n| 追踪项 | 类型 | 当前判断 | 观察信号 | 关联页面 |\n|---|---|---|---|---|\n| 日常节律 | 需要关注 | 容易晚睡 | 每周三次 | |\n| 进度 100% | 稳定 | 接近收尾 | 每天推进 | |\n| 信号%41 | 稳定 | 持续观察 | 每周回顾 | |\n");
    knowledge=await KnowledgeRuntime.create(root,"first");
    registerViewRoutes(app,knowledge);
    const encoded=(name:string)=>`/api/views/focus/${encodeURIComponent(name)}`;
    for(const name of ["进度 100%","信号%41"]) {
      const response=await app.inject(encoded(name));
      expect(response.statusCode,name).toBe(200);
      expect(response.json().signal.name,name).toBe(name);
    }
    const unknown=await app.inject(encoded("不存在的信号"));
    expect(unknown.statusCode).toBe(200);
    expect(unknown.json().signal.name).toBe("日常节律");
  } finally {
    await app.close(); await knowledge?.close(); await rm(root,{recursive:true,force:true});
  }
});

it("builds the overview road from the active knowledge base only", async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "twh-overview-route-")));
  let knowledge: KnowledgeRuntime | undefined;
  const app = Fastify();
  try {
    await writeFile(path.join(root, "the-way-here.config.yaml"), `version: 3\ndefaultKnowledgeBase: first\nknowledgeBases:\n  first:\n    name: First\n    paths:\n      wiki: vault/first/wiki\n      sources: vault/first/sources\n  second:\n    name: Second\n    paths:\n      wiki: vault/second/wiki\n      sources: vault/second/sources\n`);
    for (const [id, title] of [["first", "匿名主线甲"], ["second", "匿名主线乙"]]) {
      const folder = path.join(root, `vault/${id}/wiki/01 个人主线`);
      await mkdir(folder, { recursive: true });
      await writeFile(path.join(folder, `${title}.md`), `---\nStart: 2026-01-01\nend: 2026-06-01\n---\n# ${title}\n\n## 核心判断\n\n匿名判断。`);
    }
    knowledge = await KnowledgeRuntime.create(root, "first");
    registerViewRoutes(app, knowledge);
    const overview = await app.inject("/api/views/overview");
    expect(overview.statusCode).toBe(200);
    expect(overview.json().items.map((item: { title: string }) => item.title)).toContain("匿名主线甲");
    expect(overview.body).not.toContain("匿名主线乙");
    await knowledge.activate("second");
    const active = await app.inject("/api/views/overview");
    expect(active.json().items.map((item: { title: string }) => item.title)).toContain("匿名主线乙");
    expect(active.body).not.toContain("匿名主线甲");
  } finally {
    await app.close(); await knowledge?.close(); await rm(root, { recursive: true, force: true });
  }
});
