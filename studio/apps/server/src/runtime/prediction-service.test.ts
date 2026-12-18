import { readFileSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stateRootForVault } from "@the-way-here/run-manager";
import { KnowledgeRuntime } from "./knowledge-runtime.js";
import { predictionRuntimeDirectory } from "./prediction-store.js";
import { RunCoordinator } from "./run-coordinator.js";
import { registerPredictionRoutes } from "../routes/prediction-routes.js";
import type { AgentRuntimeEnvelope, AgentRuntimeProvider } from "./agent-runtime/types.js";
import { PredictionService } from "./prediction-service.js";
// 两个阶段之间服务要重建索引、读规则文件；机器忙的时候会超过 waitFor 默认的 1 秒。给到 5 秒，真卡住时照样会红。
const settled = <T>(check: () => T | Promise<T>) => vi.waitFor(check, { timeout: 5000 });
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });
const fullReport = JSON.parse(readFileSync(new URL("../../../../test/fixtures/life-prediction.json",import.meta.url),"utf8"));
const report = JSON.stringify({...fullReport,evidence:[],scenarios:[]});
const outlineOf=(r:any)=>({...r,scenarios:r.scenarios.map(({week,choice,dimensions,stages,actions,...outline}:any)=>outline)});
const detailOf=({id,week,choice,dimensions,stages,actions}:any)=>({id,week,choice,dimensions,stages,actions});
async function fixture() {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "twh-predict-")));
  await writeFile(path.join(root, "the-way-here.config.yaml"), "version: 3\ndefaultKnowledgeBase: demo\nknowledgeBases:\n  demo:\n    paths:\n      wiki: demo/wiki\n      sources: demo/sources\n  other:\n    paths:\n      wiki: other/wiki\n      sources: other/sources\nvalidation:\n  commands: []\n");
  await cp(fileURLToPath(new URL("../../../../../knowledge-engine/skills/consume/predict-self", import.meta.url)), path.join(root, "knowledge-engine/skills/consume/predict-self"), { recursive: true });
  await cp(fileURLToPath(new URL("../../../../../knowledge-engine/skills/common/retrieval", import.meta.url)), path.join(root, "knowledge-engine/skills/common/retrieval"), { recursive: true });
  await cp(fileURLToPath(new URL("../../../../../knowledge-engine/skills/consume/scan-understanding", import.meta.url)), path.join(root, "knowledge-engine/skills/consume/scan-understanding"), { recursive: true });
  await mkdir(path.join(root, "demo/sources"), {recursive:true});
  const folders = ["01 个人主线", "02 人生阶段", "03 关键事件与决策", "04 反复循环", "06 现实系统", "11 状态追踪"];
  for (let i = 0; i < 12; i++) {
    await writeFile(path.join(root, `demo/sources/s${i}.md`), `---\nStart: ${i === 0 ? "2024-01-01" : "2026-09-01"}\n---\n# 记录 ${i}\n${"匿名用户描述了真实选择及其后果。".repeat(15)}`);
    const folder = `demo/wiki/${folders[i % folders.length]}`;
    await mkdir(path.join(root, folder), {recursive:true});
    await writeFile(path.join(root, folder, `p${i}.md`), `# 理解 ${i}\n${"一次具体选择与复盘结论。".repeat(15)}\n[[demo/sources/s${i}]]`);
  }
  const stateFile = path.join(root, "demo/predictions/state.json");
  await mkdir(path.dirname(stateFile),{recursive:true});
  await writeFile(stateFile,JSON.stringify({knowledgeBaseId:"demo",status:"idle",assessment:{version:2,score:75,threshold:60,unlocked:true,facets:[]},assessedAt:"2026-09-01T00:00:00Z"}));
  const knowledge = await KnowledgeRuntime.create(root, "demo");
  const listeners = new Set<(e: AgentRuntimeEnvelope) => void>();
  let seq = 0;
  const start = vi.fn(async () => ({runtimeId: "codex" as const, sessionId: `session${++seq}`, turnId: "turn"}));
  const runtime = { start, recover: vi.fn(async () => ({status:"completed", finalAnswer: report})), interrupt: vi.fn(), decide: vi.fn() };
  const provider = { subscribe: (fn: (e: AgentRuntimeEnvelope) => void) => {listeners.add(fn); return () => listeners.delete(fn);}, resolve: async () => ({runtime, runtimeId:"codex", model:{id:"test"}, effort:"high"}), require: () => runtime, close: vi.fn() } as unknown as AgentRuntimeProvider;
  const app = Fastify();
  const service = new PredictionService(knowledge, provider, app.log);
  registerPredictionRoutes(app, knowledge, service);
  const finish = (session = seq, text = report) => { for(const listener of listeners) listener({ref:{runtimeId:"codex",sessionId:`session${session}`,turnId:"turn"}, event:{type:"turn.completed",outcome:"completed",finalAnswer:text}}); };
  cleanups.push(async () => {service.close(); await app.close(); await knowledge.close(); await rm(root,{recursive:true,force:true}); await rm(stateRootForVault(root),{recursive:true,force:true});});
  return { root, knowledge, provider, app, service, start, finish, runtime };
}
describe("prediction lifecycle", () => {
  it("cancels the bound native execution and ignores a late completion", async () => {
    const { service, runtime, finish } = await fixture();
    await service.request("demo", "匿名预测问题");
    await service.cancel("demo");
    expect(runtime.interrupt).toHaveBeenCalledWith({ runtimeId: "codex", sessionId: "session1", turnId: "turn" });
    finish(1);
    await settled(async () => expect((await service.view("demo")).status).toBe("failed"));
    expect((await service.view("demo")).error).toContain("用户已取消");
    expect(await service.hasActive("demo")).toBe(false);
  });
  it("opens the shipped demo with five distinct future paths", async () => {
    const {root,service,start}=await fixture();
    await cp(fileURLToPath(new URL("../../../../../vault/demo/predictions/state.json", import.meta.url)),path.join(root,"demo/predictions/state.json"));
    const view=await service.view("demo");
    expect(view.status).toBe("ready");
    expect(view.report?.scenarios).toHaveLength(5);
    expect(view.report?.scenarios.map(s=>s.pathway)).toEqual(["inertia", "willed", "willed", "willed", "wildcard"]);
    expect(view.report?.scenarios.map(s=>s.title)).toEqual([
      "继续在杭州互联网大厂工作",
      "换到杭州更合拍的团队",
      "搬到小城降低工作强度",
      "赴新加坡工作并探索定居",
      "受邀加入创业公司做产品",
    ]);
    expect(start).not.toHaveBeenCalled();
  });

  it("routes independent skills and invalidates only the changed assessment rules", async () => {
    const {root,service,start,finish}=await fixture();
    const scanSkill=path.join(root,"knowledge-engine/skills/consume/scan-understanding/SKILL.md");
    const predictionSkill=path.join(root,"knowledge-engine/skills/consume/predict-self/SKILL.md");
    await writeFile(scanSkill,(await readFile(scanSkill,"utf8"))+"\nSCAN_ONLY_SENTINEL");
    await writeFile(predictionSkill,(await readFile(predictionSkill,"utf8"))+"\nPREDICTION_ONLY_SENTINEL");
    await service.scan("demo");
    const scanPrompt=(start.mock.calls as unknown as Array<[{prompt:string}]>)[0]![0].prompt;
    expect(scanPrompt).toContain("SCAN_ONLY_SENTINEL");
    expect(scanPrompt).not.toContain("PREDICTION_ONLY_SENTINEL");
    const file=path.join(predictionRuntimeDirectory(root, "demo"), "evidence.json");
    const frozen=JSON.parse(await readFile(file,"utf8"));
    expect(frozen.lifeSearch).toBeUndefined();
    const wiki=frozen.catalogue.find((p:any)=>!p.isSource);
    const scan={version:2,facets:["health","work","play","love"].map(id=>({id,level:3,reason:"具体经历与背景充分",gaps:[],evidence:[{pageId:wiki.pageId,quote:"一次具体选择与复盘结论。"}]}))};
    finish(1,JSON.stringify(scan));
    await settled(async()=>expect((await service.view("demo")).understanding.scanStatus).toBe("ready"));
    expect((await service.view("demo")).understanding).toMatchObject({unlocked:true,stale:false});
    await writeFile(predictionSkill,(await readFile(predictionSkill,"utf8"))+"\n预测规则更新");
    expect((await service.view("demo")).understanding.stale).toBe(false);
    await service.request("demo");
    const predictionPrompt=(start.mock.calls as unknown as Array<[{prompt:string}]>)[1]![0].prompt;
    expect(predictionPrompt).toContain("PREDICTION_ONLY_SENTINEL");
    expect(predictionPrompt).not.toContain("SCAN_ONLY_SENTINEL");
    finish(2);
    await settled(async()=>expect((await service.view("demo")).status).toBe("ready"));
    const scanBeforeUpdate = await readFile(scanSkill,"utf8");
    await writeFile(scanSkill,scanBeforeUpdate+"\n扫描规则更新");
    const after=await service.view("demo");
    expect(after.understanding.stale).toBe(true);
    expect(after.stale).toBe(false);
    await writeFile(scanSkill,scanBeforeUpdate);
    expect((await service.view("demo")).understanding.stale).toBe(false);
    const commonSkill=path.join(root,"knowledge-engine/skills/common/retrieval/SKILL.md");
    await writeFile(commonSkill,(await readFile(commonSkill,"utf8"))+"\n共享检索更新");
    const sharedChanged=await service.view("demo");
    expect(sharedChanged.understanding.stale).toBe(true);
    expect(sharedChanged.stale).toBe(true);

  });

  it("makes evidence beyond the preview readable and validates its full frozen quote", async () => {
    const {root, service, start, finish, knowledge} = await fixture();
    const quote = "我想将来回到小城与父母常常见面，这是我自己的愿望。";
    await writeFile(path.join(root, "demo/sources/old.md"), `---\nStart: 2010-01-01\n---\n${"早期普通记录。".repeat(1200)}\n${quote}`);
    await mkdir(path.join(root, "other/sources"), {recursive:true});
    await writeFile(path.join(root, "other/sources/private.md"), "不属于这个知识库的愿望资料");
    await service.request("demo");
    const input = (start.mock.calls as unknown as Array<[{prompt:string}]>)[0]![0];
    expect(input.prompt).not.toContain(quote);
    const file = path.join(predictionRuntimeDirectory(root, "demo"), "evidence.json");
    expect(input.prompt).toContain(JSON.stringify(file));
    const frozen = JSON.parse(await readFile(file, "utf8"));
    expect(frozen.knowledgeBaseId).toBe("demo");
    expect(JSON.stringify(frozen)).not.toContain("不属于这个知识库的愿望资料");
    const oldPage = frozen.pages.find((p: any) => p.markdown.includes(quote));
    expect(oldPage).toBeDefined();
    expect(frozen.catalogue.some((p: any) => p.pageId === oldPage.pageId)).toBe(true);
    expect(frozen.lifeSearch.retrievalVersion).toBe(2);
    expect(frozen.retrieval.profiles.some((p: any) => p.links.length > 0)).toBe(true);
    expect(frozen.retrieval.profiles.some((p: any) => p.backlinks.length > 0)).toBe(true);
    expect(await readFile(path.join(predictionRuntimeDirectory(root,"demo"),"evidence_reader.py"),"utf8")).toContain("identity/version mismatch");
    expect(input.prompt).toContain("--action overview");
    expect(frozen.lifeSearch.scanned.sources).toBeGreaterThan(0);
    expect(frozen.lifeSearch.scanned.wiki).toBeGreaterThan(0);
    expect(frozen.lifeSearch.hits.some((hit: any) => hit.pageId === oldPage.pageId)).toBe(true);
    expect(input.prompt).toContain("生活关键词全文搜索已经完成");
    await knowledge.activate("other");
    const result = structuredClone(fullReport);
    result.evidence[0].pageId = oldPage.pageId;
    result.evidence[0].quote = quote;
    finish(1, JSON.stringify(outlineOf(result)));
    for(let i=0;i<result.scenarios.length;i++) {
      await settled(()=>expect(start).toHaveBeenCalledTimes(i+2));
      expect((await service.view("demo")).report).toBeUndefined();
      expect((await service.view("demo")).progress).toContain(`${i+1} / ${result.scenarios.length}`);
      finish(i+2,JSON.stringify(detailOf(result.scenarios[i])));
    }
    await settled(async () => expect((await service.view("demo")).status).toBe("ready"));
    const stage=JSON.parse(await readFile(path.join(predictionRuntimeDirectory(root,"demo"),"outline.json"),"utf8"));
    expect(stage.knowledgeBaseId).toBe("demo");
    expect(stage.payload.scenarios[0]).not.toHaveProperty("week");

    const saved = (await service.view("demo")).report;
    expect(saved?.evidence[0]?.quote).toBe(quote);
    expect((await service.view("other")).report).toBeUndefined();
    expect(saved?.scenarios[0]?.pathway).toBe("willed");
    for (let i=0;i<3;i++) expect((await service.view("demo")).stale).toBe(false);
    await service.request("demo");
    delete result.scenarios[0].dimensions[0].gainShare;
    finish(result.scenarios.length+2, JSON.stringify(outlineOf(result)));
    await settled(()=>expect(start).toHaveBeenCalledTimes(result.scenarios.length+3));
    finish(result.scenarios.length+3,JSON.stringify(detailOf(result.scenarios[0])));
    await settled(async () => expect((await service.view("demo")).status).toBe("failed"));
    expect((await service.view("demo")).error).toContain("gainShare");
    expect((await service.view("demo")).report).toEqual(saved);
    const contractFile = path.join(root,"knowledge-engine/skills/consume/predict-self/references/output.md");
    await writeFile(contractFile, (await readFile(contractFile,"utf8")) + "\n更新展示要求。\n");
    expect((await service.view("demo")).stale).toBe(true);
  });
  it("requires a scan rather than thoughts and runs scans without prediction", async () => {
    const {app,service,start,finish}=await fixture();
    expect((await app.inject({method:"POST",url:"/api/predictions/refresh",payload:{knowledgeBaseId:"other",thoughts:"当前想法".repeat(40)}})).statusCode).toBe(409);
    expect(start).not.toHaveBeenCalled();
    expect((await app.inject({method:"POST",url:"/api/predictions/scan",payload:{knowledgeBaseId:"other"}})).statusCode).toBe(202);
    await settled(()=>expect(start).toHaveBeenCalledTimes(1));
    expect((await service.view("other")).understanding.scanStatus).toBe("running");
    const zero={version:2,facets:["health","work","play","love"].map(id=>({id,level:0,reason:"Wiki 中没有这一维度的信息",gaps:["补充具体经历"],evidence:[]}))};
    finish(1,JSON.stringify(zero));
    await settled(async()=>expect((await service.view("other")).understanding.scanStatus).toBe("ready"));
    expect((await service.view("other")).understanding).toMatchObject({score:0,unlocked:false});
    expect((await service.view("other")).report).toBeUndefined();
    expect(start).toHaveBeenCalledTimes(1);
    await service.scan("other");
    finish(2,"invalid");
    await settled(async()=>expect((await service.view("other")).understanding.scanStatus).toBe("failed"));
    expect((await service.view("other")).understanding.score).toBe(0);
  });
  it("separates hypothetical input, rejects invalid kinds and forgets withdrawn context", async () => {
    const {app,root,service,start,finish}=await fixture();
    expect((await app.inject({method:"POST",url:"/api/predictions/refresh",payload:{knowledgeBaseId:"demo",thoughtKind:"invalid"}})).statusCode).toBe(400);
    const thoughts="如果我搬到海边生活，保留目前的远程工作呢？";
    await service.request("demo",thoughts,"hypothesis");
    const result=JSON.parse(report);
    result.evidence=[{...fullReport.evidence[0],pageId:"prediction-input/current",quote:thoughts,kind:"hypothesis"}];
    finish(1,JSON.stringify(result));
    await settled(async()=>expect((await service.view("demo")).status).toBe("ready"));
    expect((await service.view("demo")).thoughtKind).toBe("hypothesis");
    await service.request("demo","","update");
    const input=(start.mock.calls as unknown as Array<[{prompt:string}]>)[1]![0];
    expect(input.prompt).not.toContain(thoughts);
    const file=path.join(predictionRuntimeDirectory(root, "demo"), "evidence.json");
    expect(await readFile(file,"utf8")).not.toContain(thoughts);
    finish(2);
    await settled(async()=>expect((await service.view("demo")).status).toBe("ready"));
    expect((await service.view("demo")).thoughts).toBe("");
  });
  it("rejects locked libraries and invalid IDs at the HTTP boundary", async () => {
    const {app, start} = await fixture();
    expect((await app.inject({method:"POST",url:"/api/predictions/refresh",payload:{knowledgeBaseId:"other"}})).statusCode).toBe(409);
    expect((await app.inject({method:"GET",url:"/api/predictions?knowledgeBaseId=../../etc"})).statusCode).toBe(400);
    expect(start).not.toHaveBeenCalled();
  });
  it("deduplicates manual refresh, keeps the bound library, and persists across restart", async () => {
    const {knowledge, service, start, finish, provider, app} = await fixture();
    expect((await service.view("demo")).understanding.unlocked).toBe(true);
    await Promise.all([service.request("demo"),service.request("demo")]);
    expect(start).toHaveBeenCalledTimes(1);
    expect(start.mock.calls[0]).toBeDefined();
    await knowledge.activate("other");
    finish();
    await settled(async () => expect((await service.view("demo")).status).toBe("ready"));
    expect((await service.view("other")).report).toBeUndefined();
    service.close();
    const restarted = new PredictionService(knowledge,provider,app.log);
    expect((await restarted.view("demo")).report?.current).toBe(fullReport.current);
    restarted.close();
  });
  it("rejects incompatible saved structure regardless of version", async () => {
    const {root,service,finish} = await fixture();
    await service.request("demo"); finish();
    await settled(async () => expect((await service.view("demo")).status).toBe("ready"));
    const file = path.join(root, "demo/predictions/state.json");
    const state = JSON.parse(await readFile(file, "utf8")); state.report = {version:1,current:"旧结构",domains:[]};
    await writeFile(file, JSON.stringify(state));
    const old = await service.view("demo");
    expect(old).toMatchObject({status:"idle", stale:false});
    expect(old.report).toBeUndefined();
    expect(JSON.parse(await readFile(file, "utf8")).report.version).toBe(1);
  });
  it("loads structurally valid saved reports with or without obsolete metadata", async () => {
    const {root,service,finish} = await fixture();
    await service.request("demo"); finish();
    await settled(async () => expect((await service.view("demo")).status).toBe("ready"));
    const file = path.join(root, "demo/predictions/state.json");
    const state = JSON.parse(await readFile(file,"utf8"));
    expect(state.report).not.toHaveProperty("version");
    const expected = structuredClone(state.report);
    state.report.version = 999; state.report.gaps = ["obsolete"];
    await writeFile(file,JSON.stringify(state));
    const view = await service.view("demo");
    expect(view.status).toBe("ready"); expect(view.report).toEqual(expected);
    expect(view.report).not.toHaveProperty("version"); expect(view.report).not.toHaveProperty("gaps");
  });
  it("does not rerun when Wiki changes during prediction; waits for another manual request", async () => {
    const {root,service,start,finish,app} = await fixture();
    await service.request("demo"); finish(1);
    await settled(async () => expect((await service.view("demo")).status).toBe("ready"));
    await service.request("demo");
    await writeFile(path.join(root,"demo/wiki/new.md"),"# 新的理解\n一次新的具体选择。");
    finish(2);
    await settled(async () => expect((await service.view("demo")).status).toBe("failed"));
    expect(start).toHaveBeenCalledTimes(2);
    expect(await service.view("demo")).toMatchObject({stale:true,report:{current:fullReport.current}});
    expect((await service.view("demo")).error).toContain("资料或规则已更新");
    const response = await app.inject({method:"POST",url:"/api/predictions/refresh",payload:{knowledgeBaseId:"demo"}});
    expect(response.statusCode).toBe(202);
    await settled(() => expect(start).toHaveBeenCalledTimes(3));
    finish(3);
    await settled(async () => expect((await service.view("demo")).status).toBe("ready"));
  });
  it("ignores legacy automatic pending jobs on restart", async () => {
    const {root,service,provider,knowledge,app,start} = await fixture();
    const file = path.join(root, "demo/predictions/state.json");
    await mkdir(path.dirname(file), {recursive:true});
    await writeFile(file, JSON.stringify({knowledgeBaseId:"demo",status:"idle",pending:true}));
    service.close();
    const restarted = new PredictionService(knowledge,provider,app.log);
    await restarted.reconcile();
    expect(start).not.toHaveBeenCalled();
    expect((await restarted.view("demo")).status).toBe("locked");
    restarted.close();
  });
  it("retains a previous report when invalid output fails validation", async () => {
    const {service,finish} = await fixture();
    await service.request("demo");finish();
    await settled(async () => expect((await service.view("demo")).status).toBe("ready"));
    await service.request("demo");finish(2,"{broken}");
    await settled(async () => expect((await service.view("demo")).status).toBe("failed"));
    expect((await service.view("demo")).report?.current).toBe(fullReport.current);
  });
  it("captures a completion emitted before start returns its session reference", async () => {
    const {service,start,finish} = await fixture();
    start.mockImplementationOnce(async () => { finish(1); return { runtimeId: "codex", sessionId: "session1", turnId: "turn" }; });
    await service.request("demo");
    await settled(async () => expect((await service.view("demo")).status).toBe("ready"));
  });
  it("does not trigger prediction when build quality validation fails", async () => {
    const {provider,knowledge,app,finish,root,service,start} = await fixture();
    const file = path.join(root, "the-way-here.config.yaml");
    await writeFile(file, (await readFile(file, "utf8")).replace("commands: []", 'commands: [["node", "-e", "process.exit(1)"]]'));
    await knowledge.index.rebuild();
    const coordinator = new RunCoordinator(knowledge,provider,app.log);
    const run = await coordinator.start({knowledgeBaseId:"demo",mode:"write",prompt:"构建"});
    finish(1,"完成");
    await settled(async () => expect((await coordinator.get(run.id))?.status).toBe("failed"));
    expect(start).toHaveBeenCalledTimes(1);
    expect((await service.view("demo")).status).toBe("idle");
    coordinator.close();
  });
  it("recovers a completed background thread after a service restart", async () => {
    const {service,provider,knowledge,app,runtime} = await fixture();
    await service.request("demo");service.close();
    const restarted = new PredictionService(knowledge,provider,app.log);
    await restarted.reconcile();
    expect(runtime.recover).toHaveBeenCalled();
    expect((await restarted.view("demo")).status).toBe("ready");
    restarted.close();
  });
  it.each(["write", "auto", "read"] as const)("%s completion leaves prediction idle until the page API is called", async (mode) => {
    const {service,provider,knowledge,app,finish,root,start} = await fixture();
    const coordinator = new RunCoordinator(knowledge,provider,app.log);
    const run = await coordinator.start({knowledgeBaseId:"demo",mode,prompt:"构建匿名 Wiki"});
    if (mode === "write") await writeFile(path.join(root,"demo/wiki/new-build.md"), "# 构建的新内容\n新增的匿名理解。");
    finish(1,"构建完成");
    await settled(async () => expect((await coordinator.get(run.id))?.status).toBe("completed"));
    const suggestionRuns = mode === "auto" ? 1 : 0;
    await settled(() => expect(start).toHaveBeenCalledTimes(1 + suggestionRuns));
    expect((await service.view("demo")).status).toBe("idle");
    // Merely visiting the unlocked page must not start a prediction either.
    expect((await app.inject({method:"GET",url:"/api/predictions?knowledgeBaseId=demo"})).statusCode).toBe(200);
    expect(start).toHaveBeenCalledTimes(1 + suggestionRuns);
    const response = await app.inject({method:"POST",url:"/api/predictions/refresh",payload:{knowledgeBaseId:"demo"}});
    expect(response.statusCode).toBe(202);
    await settled(() => expect(start).toHaveBeenCalledTimes(2 + suggestionRuns));
    finish(2 + suggestionRuns);
    await settled(async () => expect((await service.view("demo")).status).toBe("ready"));
    coordinator.close();
  });
});

describe("bounded prediction repair and rule dependencies",()=>{
 it("repairs only an overlong text leaf once with frozen input",async()=>{
  const {service,start,finish}=await fixture();
  await service.request("demo");const candidate=JSON.parse(report);candidate.current="长".repeat(45);finish(1,JSON.stringify(candidate));
  await settled(()=>expect(start).toHaveBeenCalledTimes(2));
  const call=(start.mock.calls as unknown as Array<[{prompt:string}]>)[1]![0];expect(call.prompt).toContain("局部修复");
  finish(2,JSON.stringify({repairs:[{path:"$.current",value:"保持现有工作与生活安排"}]}));
  await settled(async()=>expect((await service.view("demo")).status).toBe("ready"));
  expect((await service.view("demo")).report?.current).toBe("保持现有工作与生活安排");
 });
 it("never lets repair replace probability or retries it again",async()=>{
  const {service,start,finish}=await fixture();await service.request("demo");const candidate=JSON.parse(report);candidate.current="长".repeat(45);finish(1,JSON.stringify(candidate));
  await settled(()=>expect(start).toHaveBeenCalledTimes(2));finish(2,JSON.stringify({repairs:[{path:"$.scenarios[0].probability",value:"100"}]}));
  await settled(async()=>expect((await service.view("demo")).status).toBe("failed"));expect(start).toHaveBeenCalledTimes(2);
 });
 it("rejects changed frozen rules rather than repairing stale output",async()=>{
  const {service,start,finish,root}=await fixture();await service.request("demo");
  const f=path.join(root,"knowledge-engine/skills/consume/predict-self/references/life-search.json");await writeFile(f,(await readFile(f,"utf8"))+"\n");
  const candidate=JSON.parse(report);candidate.current="长".repeat(45);finish(1,JSON.stringify(candidate));
  await settled(async()=>expect((await service.view("demo")).status).toBe("failed"));expect(start).toHaveBeenCalledTimes(1);
 });
 it("tracks scan instructions separately from prediction rules and detects thoughts changes",async()=>{
  const {service,finish,root}=await fixture();await service.request("demo");finish();await settled(async()=>expect((await service.view("demo")).status).toBe("ready"));
  const before=await service.view("demo");const f=path.join(root,"knowledge-engine/skills/consume/scan-understanding/references/understanding.md");await writeFile(f,(await readFile(f,"utf8"))+"\n额外扫描规则。\n");
  const after=await service.view("demo");expect(after.changeToken).toBe(before.changeToken);expect(after.stale).toBe(false);
  await service.request("demo","一个新的想法");finish(2,"bad JSON");await settled(async()=>expect((await service.view("demo")).status).toBe("failed"));expect((await service.view("demo")).stale).toBe(true);
 });
});

async function stagedFixture() {
  const f=await fixture();const full=structuredClone(fullReport);
  await writeFile(path.join(f.root,"demo/sources/staged.md"),full.evidence.map((e:any)=>e.quote).join("\n"));
  full.evidence.forEach((e:any)=>{e.pageId="sources/staged";});
  return {...f,full};
}
it("resumes a completed detail after restart without rerunning evidence or changing the planned probabilities",async()=>{
  const {root,service,start,finish,full,runtime,provider,knowledge,app}=await stagedFixture();
  await service.request("demo");finish(1,JSON.stringify(outlineOf(full)));
  await settled(()=>expect(start).toHaveBeenCalledTimes(2));service.close();
  runtime.recover.mockResolvedValueOnce({status:"completed",finalAnswer:JSON.stringify(detailOf(full.scenarios[0]))});
  const restarted=new PredictionService(knowledge,provider,app.log);cleanups.push(async()=>restarted.close());
  await restarted.reconcile();
  for(let i=1;i<full.scenarios.length;i++) {
    await settled(()=>expect(start).toHaveBeenCalledTimes(i+2));
    finish(i+2,JSON.stringify(detailOf(full.scenarios[i])));
  }
  await settled(async()=>expect((await restarted.view("demo")).status).toBe("ready"));
  expect((await restarted.view("demo")).report).toEqual(full);
  expect(JSON.parse(await readFile(path.join(predictionRuntimeDirectory(root,"demo"),"scenario-1.json"),"utf8")).payload.probability).toBe(full.scenarios[0].probability);
});
it("stops a staged run when the frozen corpus changes between details",async()=>{
  const {root,service,start,finish,full}=await stagedFixture();
  await service.request("demo");finish(1,JSON.stringify(outlineOf(full)));
  await settled(()=>expect(start).toHaveBeenCalledTimes(2));
  await writeFile(path.join(root,"demo/sources/staged.md"),"新的事实");finish(2,JSON.stringify(detailOf(full.scenarios[0])));
  await settled(async()=>expect((await service.view("demo")).status).toBe("failed"));
  expect(start).toHaveBeenCalledTimes(2);expect((await service.view("demo")).report).toBeUndefined();
  expect((await service.view("demo")).error).toContain("预测期间资料或规则已更新，请重新预测");
});
it("stops before any scenario expands when the corpus changes during the outline stage",async()=>{
  const {root,service,start,finish,full}=await stagedFixture();
  await service.request("demo");
  await writeFile(path.join(root,"demo/sources/staged.md"),"大纲阶段写入的新事实");finish(1,JSON.stringify(outlineOf(full)));
  await settled(async()=>expect((await service.view("demo")).status).toBe("failed"));
  expect(start).toHaveBeenCalledTimes(1);expect((await service.view("demo")).report).toBeUndefined();
  expect((await service.view("demo")).error).toContain("预测期间资料或规则已更新，请重新预测");
});
it("repairs only one detail fragment and continues with the next scenario",async()=>{
  const {service,start,finish,full}=await stagedFixture();
  await service.request("demo");finish(1,JSON.stringify(outlineOf(full)));
  await settled(()=>expect(start).toHaveBeenCalledTimes(2));
  finish(2,JSON.stringify({...detailOf(full.scenarios[0]),week:"长".repeat(145)}));
  await settled(()=>expect(start).toHaveBeenCalledTimes(3));
  finish(3,JSON.stringify({repairs:[{path:"$.week",value:full.scenarios[0].week}]}));
  for(let i=1;i<full.scenarios.length;i++) {
    await settled(()=>expect(start).toHaveBeenCalledTimes(i+3));finish(i+3,JSON.stringify(detailOf(full.scenarios[i])));
  }
  await settled(async()=>expect((await service.view("demo")).status).toBe("ready"));
  expect((await service.view("demo")).report).toEqual(full);
});

it("completes staged prediction with wrapped JSON and preserves bounded detail repair",async()=>{
  const {service,start,finish,full}=await stagedFixture();
  const wrap=(value:unknown)=>`已完成检索。\n\n\`\`\`json\n${JSON.stringify(value)}\n\`\`\`\n以上为当前阶段结果。`;
  await service.request("demo");finish(1,wrap(outlineOf(full)));
  await settled(()=>expect(start).toHaveBeenCalledTimes(2));
  finish(2,wrap({...detailOf(full.scenarios[0]),week:"长".repeat(145)}));
  await settled(()=>expect(start).toHaveBeenCalledTimes(3));
  finish(3,wrap({repairs:[{path:"$.week",value:full.scenarios[0].week}]}));
  for(let i=1;i<full.scenarios.length;i++) {
    await settled(()=>expect(start).toHaveBeenCalledTimes(i+3));
    finish(i+3,wrap(detailOf(full.scenarios[i])));
  }
  await settled(async()=>expect((await service.view("demo")).status).toBe("ready"));
  expect((await service.view("demo")).report).toEqual(full);
});
