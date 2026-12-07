import { createHash, randomUUID } from "node:crypto";
import { appendFile, copyFile, cp, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadVaultConfig, contentBase, resolveContentPath } from "@the-way-here/wiki-core";
import { stateRootForVault } from "@the-way-here/run-manager";

// Only portable results belong to the shareable file. Execution details stay local.
const portableFields = ["knowledgeBaseId", "status", "inputHash", "reportHash", "generatedAt", "error", "report", "thoughts", "thoughtKind", "inputCleared", "job", "assessment", "assessmentHash", "assessedAt", "scanError", "scanFailed"];
// Fields that describe a job in progress. They never stand in for a settled result.
const runningFields = ["job", "error", "inputHash", "scanError", "scanFailed"];
// What the person typed for the run in progress. It is kept before the run settles.
const inputFields = ["thoughts", "thoughtKind", "inputCleared"];

/** Execution state of a library's predictions on this device. It never lives in the
 * content: another device cannot use it, and startup would try to resume the job. */
export const predictionRuntimeDirectory = (vaultRoot: string, id: string) =>
  path.join(stateRootForVault(vaultRoot), "prediction-runtime", createHash("sha256").update(id).digest("hex"));

const pick = (fields: string[], state: Record<string, any>) => Object.fromEntries(fields.filter(key => state[key] !== undefined).map(key => [key, state[key]]));
const omit = (fields: string[], state: Record<string, any>) => Object.fromEntries(Object.entries(state).filter(([key]) => !fields.includes(key)));

export class PredictionStore {
  constructor(private root: string) {}
  private loads = new Map<string, Promise<any>>();
  async directory(id: string) {
    const config = await loadVaultConfig(this.root, id);
    const dir = resolveContentPath(this.root, config, path.join(path.dirname(config.paths.wiki), "predictions"));
    // Reject symlinks even when they point to another library inside the content base.
    const base = contentBase(this.root, config);
    const relative = path.relative(base, dir);
    if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("预测目录超出内容根边界");
    let current = base;
    for (const part of relative.split(path.sep)) {
      current = path.join(current, part);
      try { if ((await lstat(current)).isSymbolicLink()) throw new Error("预测目录不允许符号链接"); }
      catch (error: any) { if (error.code !== "ENOENT") throw error; }
    }
    return dir;
  }
  private async safeFile(dir: string, name: string) {
    const file = path.join(dir, name);
    try { if ((await lstat(file)).isSymbolicLink()) throw new Error("预测文件不允许符号链接"); }
    catch (error: any) { if (error.code !== "ENOENT") throw error; }
    return file;
  }
  async runtimeDirectory(id: string) {
    const dir = predictionRuntimeDirectory(this.root, id);
    await mkdir(dir, {recursive:true});
    return dir;
  }
  /** An older version kept execution state in `predictions/.runtime` inside the content.
   * Move it here once so it stops travelling with the knowledge base. */
  async relocateRuntime(id: string) {
    const legacy = await this.safeFile(await this.directory(id), ".runtime");
    try { if (!(await lstat(legacy)).isDirectory()) return; }
    catch (error: any) { if (error.code === "ENOENT") return; throw error; }
    const target = await this.runtimeDirectory(id);
    for (const entry of await readdir(legacy, { withFileTypes: true })) {
      const source = path.join(legacy, entry.name), destination = path.join(target, entry.name);
      try { await lstat(destination); continue; }
      catch (error: any) { if (error.code !== "ENOENT") throw error; }
      // This device keeps what it can still resume; whatever another device synced here
      // simply leaves the content again.
      try { await rename(source, destination); }
      catch (error: any) { if (error.code !== "EXDEV") throw error; await cp(source, destination, { recursive: true }); await rm(source, { recursive: true, force: true }); }
    }
    await rm(legacy, { recursive: true, force: true });
  }
  private async read(file: string) {
    try { return JSON.parse(await readFile(file, "utf8")); }
    catch(error: any) { if(error.code === "ENOENT") return undefined; throw error; }
  }
  private async atomic(file: string, state: unknown) {
    await mkdir(path.dirname(file), {recursive:true});
    const temp = `${file}.${randomUUID()}.tmp`;
    await writeFile(temp, JSON.stringify(state, null, 2) + "\n", {mode:0o600});
    await rename(temp, file);
  }
  async load(id: string): Promise<any> {
    const pending = this.loads.get(id);
    if (pending) return structuredClone(await pending);
    const task = this.loadStored(id);
    this.loads.set(id, task);
    try { return structuredClone(await task); } finally { this.loads.delete(id); }
  }
  private async loadStored(id: string): Promise<any> {
    const dir = await this.directory(id);
    const file = await this.safeFile(dir, "state.json");
    let state = await this.read(file);
    if (!state) {
      const legacy = path.join(stateRootForVault(this.root), "predictions", createHash("sha256").update(id).digest("hex"));
      state = await this.read(path.join(legacy, "state.json"));
      if (!state) return {knowledgeBaseId:id,status:"idle"};
      if (state.knowledgeBaseId !== id) throw new Error("预测数据与知识库不匹配");
      // Preserve old files as a recovery copy; never replace an existing new report.
      const runtime = await this.runtimeDirectory(id);
      try { await copyFile(path.join(legacy, "evidence.json"), await this.safeFile(runtime,"evidence.json")); }
      catch(error:any) { if(error.code !== "ENOENT") throw error; }
      await this.save(state);
    }
    if (state.knowledgeBaseId !== id) throw new Error("预测数据与知识库不匹配");
    const runtime = await this.read(await this.safeFile(predictionRuntimeDirectory(this.root, id), "state.json"));
    return runtime && runtime.revision === state.revision ? {...state,...runtime.state} : state;
  }
  async saveStage(id:string,inputHash:string,name:string,payload:unknown) {
    if(!/^(outline|scenario-[1-5])$/.test(name))throw new Error("非法预测阶段文件");
    const file=await this.safeFile(await this.runtimeDirectory(id),`${name}.json`);
    await this.atomic(file,{knowledgeBaseId:id,inputHash,payload});
  }
  async resetRetrievalTrace(id: string, inputHash: string) {
    const file = await this.safeFile(await this.runtimeDirectory(id), "retrieval.jsonl");
    await writeFile(file, JSON.stringify({knowledgeBaseId:id,inputHash}) + "\n", {mode:0o600});
  }
  async recordRetrieval(id: string, inputHash: string, event: unknown) {
    const file = await this.safeFile(await this.runtimeDirectory(id), "retrieval.jsonl");
    // Trace is diagnostic, bounded, private, and never an input to the next prediction.
    try { if ((await lstat(file)).size >= 1_600_000) return; }
    catch(error:any) { if(error.code !== "ENOENT") throw error; await this.resetRetrievalTrace(id,inputHash); }
    await appendFile(file, JSON.stringify({inputHash,event}) + "\n");
  }
  /** The settled result a job in progress must not disturb: the previous settled file,
   * or what the job itself still holds from before it started. */
  private settledView(state: Record<string, any>, previous: any, revision: string) {
    const settled = previous && previous.status !== "running";
    const kept = settled ? pick(portableFields, previous) : omit(runningFields, pick(portableFields, state));
    return { knowledgeBaseId: state.knowledgeBaseId, ...kept, ...pick(inputFields, state), ...(settled ? {} : { status: kept.report ? "ready" : "idle" }), revision };
  }
  async save(state: any) {
    const dir = await this.directory(state.knowledgeBaseId);
    const revision = randomUUID();
    const values = omit(["revision"], state);
    // While a job runs, the shareable file keeps showing the last settled result. A device
    // that only receives that file must not see a job it cannot reach, or fail it at startup.
    const running = state.status === "running";
    const portable = running
      ? await this.settledView(state, await this.read(await this.safeFile(dir, "state.json")), revision)
      : { ...pick(portableFields, state), revision };
    // The whole running state is execution state: this device overlays it on the settled
    // view because both files carry the same revision.
    const execution = running ? values : omit(portableFields, values);
    const runtime = await this.runtimeDirectory(state.knowledgeBaseId);
    // Commit portable state last; a mismatched interrupted runtime write is ignored.
    await this.atomic(await this.safeFile(runtime,"state.json"), {revision,state:execution});
    await this.atomic(await this.safeFile(dir,"state.json"), portable);
  }
}
