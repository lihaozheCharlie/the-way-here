import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  DreamInputError, discoverDreamConversations, discoverDreamPoints, getDreamSuggestions, listDreamPoints,
} from "@the-way-here/life-views";
import type { DreamPointDescription, WikiRun, DreamRun, DreamRunListItem, DreamStartInput } from "@the-way-here/shared";
import { buildDreamEvidence, parseRetrievalPolicy } from "@the-way-here/wiki-core";
import { executableTool } from "../../services/bundled-tools.js";
import type { AgentRuntimeProvider } from "../agent-runtime/types.js";
import { ContentNotReadyError, type KnowledgeRuntime } from "../knowledge-runtime.js";
import { checkDreamTopic, conversationPoint, discoveryKey, evidenceAvailability, horizonDate, localDate, resolvePoint } from "./dream-points.js";
import { DreamBusyError, DreamRuntimeError, cancelled, dreamMessage, shutdown } from "./dream-errors.js";
import { dreaming, retrieval, transientFiles } from "./dream-files.js";
import { DreamRunner } from "./dream-runner.js";
import { recommendChoices } from "./dream-suggestions.js";
import type { DreamInputs } from "./dream-types.js";
import { DreamStore, dreamDigest, isActiveDream, isDreamRunId, type DreamLibraryState, type StoredDream } from "../../modules/dreams/dream-store.js";

export { DreamBusyError, DreamRuntimeError } from "./dream-errors.js";

export class DreamService {
  private readonly active = new Map<string, { id: string; controller: AbortController; work: Promise<void> }>();
  private readonly previews = new Map<string, { controller: AbortController; work: Promise<string[]> }>();
  private readonly runWrites = new Map<string, Promise<unknown>>();
  private readonly collectionWrites = new Map<string, Promise<unknown>>();
  private closed = false;
  private readonly runner: DreamRunner;

  constructor(
    private readonly knowledge: KnowledgeRuntime,
    private readonly runtimes: AgentRuntimeProvider,
    private readonly log: { error: (error: unknown) => void },
    private readonly store = new DreamStore(knowledge.vaultRoot),
    private readonly conversations?: (knowledgeBaseId: string) => Promise<WikiRun[]>,
  ) {
    this.runner = new DreamRunner(knowledge, runtimes, log, store);
  }

  async candidates(knowledgeBaseId: string) {
    return listDreamPoints((await this.knowledge.resolve(knowledgeBaseId)).index);
  }

  async workspacePoints(knowledgeBaseId: string) {
    const [{ index }, collection] = await Promise.all([this.knowledge.resolve(knowledgeBaseId), this.store.collection(knowledgeBaseId)]);
    const defaultPoints = discoverDreamPoints(index);
    const recent = collection.discovered.length ? discoverDreamPoints(index, true)
      .filter(point => "pageId" in point.source && collection.discovered.includes(point.source.pageId)) : [];
    return {
      decisions: [...defaultPoints, ...recent.filter(point => !defaultPoints.some(item =>
        "pageId" in item.source && "pageId" in point.source && item.source.pageId === point.source.pageId)),
        ...Object.entries(collection.conversations ?? {}).map(([id, point]) => conversationPoint(id, point))]
        .map(point => ({ ...point, fresh: collection.freshPoints?.includes(discoveryKey(point)) || undefined })),
      described: Object.entries(collection.descriptions).map(([pointId, point]) => ({
        source: { kind: "self-described" as const, pointId }, title: point.title, suggestedDecisionAt: point.decisionAt,
        notes: { actualChoice: point.actualChoice, aftermath: point.aftermath, situation: point.situation, scenario: point.scenario },
      })),
      collection: { favorites: collection.favorites, insights: collection.insights.map(item => ({
        ...item, sourceDeleted: collection.deletedRuns?.includes(item.runId) || undefined,
      })), pointPreferences: collection.pointPreferences },
    };
  }

  async discover(knowledgeBaseId: string) {
    const { index } = await this.knowledge.resolve(knowledgeBaseId);
    const beforeScan = discoverDreamPoints(index).map(discoveryKey);
    const [, runs] = await Promise.all([index.rebuild(), this.conversations?.(knowledgeBaseId) ?? []]);
    const conversations = discoverDreamConversations(runs.filter(run => run.knowledgeBaseId === knowledgeBaseId), localDate());
    const wiki = discoverDreamPoints(index);
    const defaults = new Set(wiki.flatMap(point => "pageId" in point.source ? [point.source.pageId] : []));
    const candidates = discoverDreamPoints(index, true).filter(point => "pageId" in point.source && !defaults.has(point.source.pageId));
    return this.updateCollection(knowledgeBaseId, collection => {
      const known = new Set(collection.discovered);
      const fresh = candidates.filter(point => "pageId" in point.source && !known.has(point.source.pageId));
      collection.discovered = candidates.flatMap(point => "pageId" in point.source ? [point.source.pageId] : []);
      const newConversations = conversations.filter(item => !collection.conversations?.[item.id]);
      collection.conversations = Object.fromEntries(conversations.map(item => [item.id, item.point]));
      const seenWiki = new Set(collection.scannedWiki ?? beforeScan);
      collection.scannedWiki = wiki.map(discoveryKey);
      const found = [...wiki.filter(point => !seenWiki.has(discoveryKey(point))), ...fresh,
        ...newConversations.map(item => conversationPoint(item.id, item.point))];
      collection.freshPoints = found.map(discoveryKey);
      return found.map(point => ({ ...point, fresh: true }));
    });
  }

  async describe(knowledgeBaseId: string, description: DreamPointDescription) {
    if (description.decisionAt && description.decisionAt.latest > localDate()) throw new DreamInputError("入梦日期不能晚于今天");
    return this.updateCollection(knowledgeBaseId, collection => {
      const pointId = randomUUID();
      collection.descriptions[pointId] = description;
      return { source: { kind: "self-described" as const, pointId }, title: description.title,
        notes: { situation: description.situation, actualChoice: description.actualChoice, aftermath: description.aftermath, scenario: description.scenario },
        suggestedDecisionAt: description.decisionAt };
    });
  }

  async environment(input: DreamStartInput) {
    const { index } = await this.knowledge.resolve(input.knowledgeBaseId);
    const point = await resolvePoint(this.store, input, index);
    const until = horizonDate(point.decisionAt.latest, point.horizon);
    const { before, after } = evidenceAvailability(point, index.list(), until);
    const suggestions = "pageId" in point.source ? getDreamSuggestions(index, point.source.pageId) : { suggestions: [] };
    return { before, after, until, ...suggestions };
  }

  recommend(input: DreamStartInput, signal: AbortSignal) {
    const { knowledgeBaseId } = input;
    if (this.closed) throw shutdown;
    if (this.previews.has(knowledgeBaseId)) throw new DreamBusyError("这个知识库正在推荐备选");
    const controller = new AbortController();
    const bounded = AbortSignal.any([controller.signal, signal, AbortSignal.timeout(90_000)]);
    const work = recommendChoices(input, bounded, { knowledge: this.knowledge, runtimes: this.runtimes, store: this.store, log: this.log }).finally(() => this.previews.delete(knowledgeBaseId));
    this.previews.set(knowledgeBaseId, { controller, work });
    return work;
  }

  async setPointPreference(knowledgeBaseId: string, key: string, preference: "saved" | "ignored" | null) {
    const [stages, workspace] = await Promise.all([this.candidates(knowledgeBaseId), this.workspacePoints(knowledgeBaseId)]);
    const known = [...stages, ...workspace.decisions, ...workspace.described].some(({ source }) =>
      source.kind + ":" + ("pageId" in source ? source.pageId : source.pointId) === key);
    if (!known && preference !== null) return;
    return this.updateCollection(knowledgeBaseId, collection => {
      const preferences = collection.pointPreferences ??= {};
      if (preference === null) delete preferences[key];
      else preferences[key] = preference;
      return { preference };
    });
  }

  async favorite(knowledgeBaseId: string, runId: string, on: boolean) {
    if (!await this.get(knowledgeBaseId, runId)) return;
    return this.updateCollection(knowledgeBaseId, collection => {
      if (collection.deletedRuns?.includes(runId)) return;
      const ids = new Set(collection.favorites);
      if (on) ids.add(runId); else ids.delete(runId);
      collection.favorites = [...ids];
      return { favorite: on };
    });
  }

  async insight(knowledgeBaseId: string, runId: string, key: number) {
    const run = await this.get(knowledgeBaseId, runId);
    const report = run?.report;
    const nodes = report?.branches.flatMap(branch => branch.timeline) ?? [];
    const verified = nodes.some(node => node.review.verdict !== "unknown" && node.review.evidence.length);
    const supported = nodes.some(node => node.review.verdict === "supported" || node.review.verdict === "partial");
    const text = verified && report && (report.takeaways ?? (supported ? [report.summary] : []))[key];
    if (!text) return;
    return this.updateCollection(knowledgeBaseId, collection => {
      if (collection.deletedRuns?.includes(runId)) return;
      const existing = collection.insights.find(item => item.runId === runId && item.key === key && item.text === text);
      if (existing) return existing;
      const item = { runId, key, text, savedAt: new Date().toISOString() };
      collection.insights.push(item);
      return item;
    });
  }

  private updateCollection<T>(id: string, change: (collection: DreamLibraryState) => T): Promise<T> {
    const task = (this.collectionWrites.get(id) ?? Promise.resolve()).catch(() => undefined).then(async () => {
      const collection = await this.store.collection(id);
      const result = change(collection);
      await this.store.saveCollection(id, collection);
      return result;
    });
    this.collectionWrites.set(id, task);
    void task.finally(() => {
      if (this.collectionWrites.get(id) === task) this.collectionWrites.delete(id);
    }).catch(() => undefined);
    return task;
  }

  async list(knowledgeBaseId: string): Promise<DreamRunListItem[]> {
    return (await this.store.list(knowledgeBaseId)).map(({ run: { report, ...run } }) => {
      if (!report) return run;
      const verified = report.branches.some(branch => branch.timeline.some(node => node.review.verdict !== "unknown" && node.review.evidence.length));
      return { ...run, branchCount: report.branches.length, verification: report.verification === "unreviewed" || !verified ? "unreviewed" : "reviewed" };
    });
  }

  async get(knowledgeBaseId: string, id: string) {
    return (await this.store.load(knowledgeBaseId, id))?.run;
  }

  async hasActive(knowledgeBaseId: string) {
    return this.runWrites.has(knowledgeBaseId) || this.active.has(knowledgeBaseId) || this.previews.has(knowledgeBaseId) ||
      (await this.store.list(knowledgeBaseId)).some(({ run }) => isActiveDream(run));
  }

  start(input: DreamStartInput): Promise<DreamRun> {
    return this.changeRun(input.knowledgeBaseId, () => this.prepare(input));
  }

  private changeRun<T>(knowledgeBaseId: string, change: () => Promise<T>): Promise<T> {
    const task = (this.runWrites.get(knowledgeBaseId) ?? Promise.resolve()).catch(() => undefined).then(change);
    this.runWrites.set(knowledgeBaseId, task);
    void task.finally(() => {
      if (this.runWrites.get(knowledgeBaseId) === task) this.runWrites.delete(knowledgeBaseId);
    }).catch(() => undefined);
    return task;
  }

  cancel(knowledgeBaseId: string, id: string) {
    return this.changeRun(knowledgeBaseId, () => this.cancelRun(knowledgeBaseId, id));
  }

  private async cancelRun(knowledgeBaseId: string, id: string) {
    const state = await this.store.load(knowledgeBaseId, id);
    if (!state || !isActiveDream(state.run)) return state?.run;
    const execution = this.active.get(knowledgeBaseId);
    if (execution?.id === id) {
      execution.controller.abort(cancelled);
      await execution.work;
      return this.get(knowledgeBaseId, id);
    }
    await this.runner.finish(state, "cancelled", cancelled.message);
    return state.run;
  }

  resume(knowledgeBaseId: string, id: string) {
    return this.changeRun(knowledgeBaseId, () => this.resumeRun(knowledgeBaseId, id));
  }

  private async resumeRun(knowledgeBaseId: string, id: string) {
    const state = await this.store.load(knowledgeBaseId, id);
    if (!state || !state.run.resumable) return;
    const finishing = this.active.get(knowledgeBaseId);
    if (finishing?.id === id && !isActiveDream(state.run)) await finishing.work;
    if (this.closed || this.active.has(knowledgeBaseId)) throw new DreamBusyError("这个知识库已有梦境正在生成");
    if ((await this.store.list(knowledgeBaseId)).some(item => isActiveDream(item.run))) throw new DreamBusyError("这个知识库已有梦境正在生成");
    // Continuing needs the frozen evidence and the runtime session, which only the
    // device that started the run holds. Elsewhere the dream stays readable.
    if (!await this.store.hasWork(knowledgeBaseId, id)) throw new DreamInputError("这份梦境是在另一台设备上生成的，请回到那台设备续跑");
    state.retrying = true;
    state.run = { ...state.run, status: "queued", error: undefined, finishedAt: undefined, resumable: undefined };
    // Persist the queued state before launching: a concurrent resume reads disk and
    // would otherwise restart this run from the stale failed snapshot.
    await this.store.save(state);
    if (this.closed) throw shutdown;
    this.launch(state);
    return structuredClone(state.run);
  }

  delete(knowledgeBaseId: string, id: string) {
    return this.changeRun(knowledgeBaseId, async () => {
      const state = await this.store.load(knowledgeBaseId, id);
      if (!state) return (await this.store.collection(knowledgeBaseId)).deletedRuns?.includes(id) ?? false;
      if (isActiveDream(state.run)) await this.cancelRun(knowledgeBaseId, id);
      else {
        const finishing = this.active.get(knowledgeBaseId);
        if (finishing?.id === id) await finishing.work;
      }
      // Publish the deletion and favorite cleanup together before removing files.
      await this.updateCollection(knowledgeBaseId, collection => {
        (collection.deletedRuns ??= []).push(id);
        collection.favorites = collection.favorites.filter(runId => runId !== id);
      });
      await this.store.removeRunFiles(knowledgeBaseId, id).catch(error => this.log.error(error));
      this.knowledge.events.broadcast("dream", { id, knowledgeBaseId, deleted: true });
      return true;
    });
  }

  async reconcile() {
    await Promise.all(this.knowledge.index.config.knowledgeBases.map(async ({ id }) => {
      try {
        // An older version kept finished dreams in app state; bring them into the content once.
        await this.store.migrateLibrary(id);
        await this.honourDeletions(id);
        const active = (await this.store.list(id)).filter(({ run }) => isActiveDream(run));
        const [current, ...superseded] = active;
        for (const stale of superseded) await this.runner.finish(stale, "failed", "此知识库已有更新的梦境任务");
        if (current) this.launch(current);
      } catch (error) {
        this.log.error(error);
      }
    }));
  }

  /** Another device may have deleted a dream: the shared collection records it as a
   * tombstone, and the files here are dropped to match. */
  async honourDeletions(knowledgeBaseId: string) {
    try {
      const { deletedRuns = [] } = await this.store.collection(knowledgeBaseId);
      await Promise.all(deletedRuns.filter(isDreamRunId).map(runId => this.store.removeRunFiles(knowledgeBaseId, runId).catch(error => this.log.error(error))));
    } catch (error) {
      this.log.error(error);
    }
  }

  async close() {
    this.closed = true;
    for (const { controller } of this.previews.values()) controller.abort(shutdown);
    await Promise.allSettled([...this.runWrites.values(), ...this.collectionWrites.values()]);
    for (const { controller } of this.active.values()) controller.abort(shutdown);
    await Promise.allSettled([...Array.from(this.active.values(), ({ work }) => work), ...Array.from(this.previews.values(), ({ work }) => work)]);
  }

  private async prepare(input: DreamStartInput): Promise<DreamRun> {
    if (this.closed) throw shutdown;
    const { knowledgeBaseId } = input;
    const { index, config } = await this.knowledge.resolve(knowledgeBaseId);
    if (config.knowledgeBaseId !== knowledgeBaseId) throw new DreamInputError("知识库不匹配");
    // A dream freezes the whole library as evidence; it must all be on this device.
    try { await this.knowledge.assertContentReady(knowledgeBaseId); }
    catch (error) { if (error instanceof ContentNotReadyError) throw new DreamBusyError(error.message); throw error; }
    const point = await resolvePoint(this.store, input, index);
    checkDreamTopic(point);
    if (input.previousRunId && !await this.get(knowledgeBaseId, input.previousRunId)) throw new DreamInputError("当前知识库没有这份梦境");
    const until = horizonDate(point.decisionAt.latest, point.horizon);
    const pages = index.list().map(page => index.get(page.id)!);
    const root = this.knowledge.vaultRoot;
    const readerPath = process.env.TWH_BUNDLED_ENGINE
      ? executableTool(retrieval + "/scripts/evidence_reader.py", root)
      : path.join(root, retrieval, "scripts/evidence_reader.py");
    const read = (file: string) => readFile(path.join(root, file), "utf8");
    const [policy, guide, shared, skill, protocol, reader, previous] = await Promise.all([
      read(retrieval + "/references/source-policy.json"),
      read(retrieval + "/references/tools.md"),
      read(retrieval + "/SKILL.md"),
      read(dreaming + "/SKILL.md"),
      read(dreaming + "/references/workflow.md"),
      readFile(readerPath, "utf8"),
      this.store.list(knowledgeBaseId),
    ]);
    const evidence = buildDreamEvidence(knowledgeBaseId, pages, point.decisionAt.earliest, parseRetrievalPolicy(JSON.parse(policy)), point);
    const { before, after, sourceDates } = evidenceAvailability(point, pages, until);
    const instructions = [shared, guide, skill, protocol].join("\n\n");
    const decision = JSON.stringify(evidence.decision);
    const review = JSON.stringify(evidence.review);
    const selection = await this.runtimes.resolve(input.runtimeId, undefined, undefined).catch(error => {
      throw new DreamRuntimeError(dreamMessage(error));
    });
    const fingerprint = dreamDigest(JSON.stringify([
      2, point, input.previousRunId, until, evidence.decision.inputHash, evidence.review.inputHash, after, sourceDates, instructions, reader,
      selection.runtimeId, selection.model.id, selection.effort,
    ]));
    const duplicate = previous.find(item => item.fingerprint === fingerprint &&
      item.run.status !== "failed" && item.run.status !== "cancelled");
    if (duplicate) return duplicate.run;
    if (previous.some(({ run }) => isActiveDream(run)) || this.active.has(knowledgeBaseId)) {
      throw new DreamBusyError("这个知识库已有梦境正在生成");
    }
    if (this.closed) throw shutdown;
    const id = randomUUID();
    const state: StoredDream = {
      version: 1, config, fingerprint, effort: selection.effort,
      run: { id, knowledgeBaseId, point, runtimeId: selection.runtimeId, model: selection.model.id, status: "queued", previousRunId: input.previousRunId,
        until, environment: { before, after }, createdAt: new Date().toISOString() },
    };
    const inputs: DreamInputs = {
      protocolVersion: 2,
      fingerprint, instructions, sourceIds: evidence.sourceIds, sourceDates, postDecisionEvidence: after > 0,
      decisionDigest: dreamDigest(decision), reviewDigest: dreamDigest(review), readerDigest: dreamDigest(reader),
    };
    const frozen = await Promise.allSettled([
      this.store.write(knowledgeBaseId, id, "decision-evidence.json", decision),
      this.store.write(knowledgeBaseId, id, "review-evidence.json", review),
      this.store.write(knowledgeBaseId, id, "evidence-reader.py", reader),
      this.store.writeJson(knowledgeBaseId, id, "inputs.json", inputs),
    ]);
    const failedWrite = frozen.find(result => result.status === "rejected");
    try {
      if (failedWrite) throw failedWrite.reason;
      await this.store.save(state);
    } catch (error) {
      await this.store.remove(knowledgeBaseId, id, transientFiles).catch(cleanupError => this.log.error(cleanupError));
      throw error;
    }
    const accepted = structuredClone(state.run);
    if (!this.closed) this.launch(state);
    return accepted;
  }

  private launch(state: StoredDream) {
    const { knowledgeBaseId } = state.run;
    if (this.active.has(knowledgeBaseId) || this.closed) return;
    const controller = new AbortController();
    const work = this.runner.process(state, controller).catch(error => this.log.error(error)).finally(() => this.active.delete(knowledgeBaseId));
    this.active.set(knowledgeBaseId, { id: state.run.id, controller, work });
  }
}
