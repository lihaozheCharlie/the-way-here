import { readFile } from "node:fs/promises";
import { parseDreamDraft, parseDreamFinding, parseDreamGrounding, parseDreamJson, parseDreamPlan, parseDreamReview, type DreamBranch, type DreamPlan, type DreamReview } from "@the-way-here/life-views";
import type { DreamFinding, DreamRun } from "@the-way-here/shared";
import { dreamTitle } from "@the-way-here/shared";
import { dreamGroundPageId, withDreamGroundFacts, withDreamStoryBible } from "@the-way-here/wiki-core";
import { executableTool } from "../../services/bundled-tools.js";
import type { AgentExecutionRef, AgentRuntimeProvider } from "../agent-runtime/types.js";
import type { KnowledgeRuntime } from "../knowledge-runtime.js";
import { DreamStore, dreamDigest, type StoredDream } from "../../modules/dreams/dream-store.js";
import { DreamStepError, cancelled, dreamMessage, shutdown } from "./dream-errors.js";
import { executeDreamTurn } from "./dream-execution.js";
import { retrieval, transientFiles } from "./dream-files.js";
import { buildDreamReport, unavailableReview } from "./dream-report.js";
import type { BranchResult, Context, DreamInputs } from "./dream-types.js";

const turnTimeoutMinutes = 20;

type Phase = "ground" | "plan" | "verify" | "enrich" | "organize" | "refine" | "calibrate" | "review";
const phaseLabels: Record<Phase, string> = {
  ground: "还原当时", plan: "规划分岔", verify: "查找分支依据", enrich: "补充分支依据",
  organize: "推演分支", refine: "审梦修订", calibrate: "盲推实际选择以回测", review: "核对并整理结果",
};

export class DreamRunner {
  constructor(
    private readonly knowledge: KnowledgeRuntime,
    private readonly runtimes: AgentRuntimeProvider,
    private readonly log: { error: (error: unknown) => void },
    private readonly store: DreamStore,
  ) {}

  private async save(state: StoredDream) {
    await this.store.save(state);
    const { id, knowledgeBaseId, status, phase, progress, finishedAt } = state.run;
    this.knowledge.events.broadcast("dream", { id, knowledgeBaseId, status, phase, progress, finishedAt });
  }
  async finish(state: StoredDream, status: DreamRun["status"], error?: string) {
    state.run = { ...state.run, status, error, finishedAt: new Date().toISOString(), phase: undefined };
    await this.save(state);
    if (!state.run.resumable) await this.store.remove(state.run.knowledgeBaseId, state.run.id, transientFiles).catch(error => this.log.error(error));
  }
  private async loadContext(state: StoredDream, signal: AbortSignal): Promise<Context> {
    const { knowledgeBaseId, id } = state.run;
    const read = async (name: string) => readFile(await this.store.file(knowledgeBaseId, id, name), "utf8");
    const [inputs, decision, review, reader] = await Promise.all([
      this.store.readJson<DreamInputs>(knowledgeBaseId, id, "inputs.json"),
      read("decision-evidence.json"), read("review-evidence.json"), read("evidence-reader.py"),
    ]);
    if (inputs?.fingerprint !== state.fingerprint || inputs.decisionDigest !== dreamDigest(decision) ||
      inputs.reviewDigest !== dreamDigest(review) || inputs.readerDigest !== dreamDigest(reader)) throw new Error("梦境冻结资料已损坏或被替换");
    return { state, inputs, decision: JSON.parse(decision), review: JSON.parse(review), signal };
  }
  async process(state: StoredDream, controller: AbortController) {
    try {
      state.run.status = "running";
      state.run.updates = [];
      const context = await this.loadContext(state, controller.signal);
      if (context.inputs.protocolVersion === 2) {
        state.run.phase = "ground";
        await this.save(state);
        context.groundedFacts = (await this.step(context, "ground", "ground", { point: state.run.point },
          output => parseDreamGrounding(output, context.review, state.run.point.decisionAt.earliest))).facts;
        if (context.groundedFacts.length) state.run.updates.push({ label: "还原当时", text: `找到 ${context.groundedFacts.length} 条当时已知、有原文可查的事实。` });
        if (context.groundedFacts.length) {
          context.decision = withDreamGroundFacts(context.decision, context.groundedFacts);
          await this.store.writeJson(state.run.knowledgeBaseId, state.run.id, "grounded-evidence.json", context.decision);
        }
      }
      state.run.phase = "plan";
      await this.save(state);
      const { decisionAt, question, stageStart, alternatives } = state.run.point;
      const { source, title, scenario } = state.run.point;
      const description = source.kind === "self-described" || source.kind === "conversation" ? title : undefined;
      // Keep the retrospective stage title and ID out of all decision-time prompts.
      const plan: DreamPlan = context.decision.pages.length || description || question || alternatives?.length
        ? await this.step(context, "plan", "plan", {
          decisionAt, question, description, stageStart, alternatives, scenario, until: state.run.until, groundedFactsPageId: context.groundedFacts?.length ? dreamGroundPageId : undefined,
        }, output => parseDreamPlan(output, context.inputs.protocolVersion === 2, alternatives?.length))
        : { decision: "没有可用于还原该时点的同期记录", branches: [] };
      state.run.title = dreamTitle({ point: state.run.point, title: plan.title ?? state.run.title });
      if (plan.storyBible?.length) {
        context.storyBible = plan.storyBible;
        context.decision = withDreamStoryBible(context.decision, plan.storyBible);
        await this.store.writeJson(state.run.knowledgeBaseId, state.run.id, "bible-evidence.json", context.decision);
      }
      state.run.phase = "analyze";
      state.run.progress = { finished: 0, total: plan.branches.length };
      if (plan.branches.length) state.run.updates.push({ label: "规划分岔", text: plan.branches.map(branch => branch.title).join("、") });
      await this.save(state);
      const results: BranchResult[] = [];
      for (let i = 0; i < plan.branches.length; i += 2) {
        controller.signal.throwIfAborted();
        const batch = await Promise.allSettled(plan.branches.slice(i, i + 2)
          .map((branch, offset) => this.analyze(context, plan, branch, i + offset)));
        for (const result of batch) {
          if (result.status === "rejected") throw result.reason;
          results.push(result.value);
          const first = result.value.analysis?.draft.timeline[0];
          if (first) state.run.updates.push({ label: result.value.branch.title, text: first.horizon });
        }
        state.run.progress.finished = results.length;
        await this.save(state);
      }
      if (results.length && results.every(result => result.error)) throw new DreamStepError(results[0]!.error!);
      const prior = state.retrying ? state.run.report : undefined;
      const choice = state.run.point.actualChoice;
      let blind: string[] = [];
      if (choice && context.decision.pages.length && context.inputs.postDecisionEvidence !== false && !prior?.backtest) {
        state.run.phase = "calibrate";
        await this.save(state);
        const draft = await this.step(context, "calibrate", "calibrate", {
          decisionAt, until: state.run.until, actualChoice: choice,
        }, output => parseDreamDraft(output, context.decision, decisionAt.earliest, state.run.until));
        blind = draft.timeline.map(row => row.possibility);
      }
      state.run.phase = "review";
      await this.save(state);
      const expected = results.flatMap(({ branch, analysis }) => analysis?.draft.timeline.length
        ? [{ id: branch.id, count: analysis.draft.timeline.length }] : []);
      const retained = expected.flatMap(({ id, count }) => {
        const previous = prior?.branches.find(branch => branch.id === id && branch.status === "reviewed" && branch.timeline.length === count);
        return previous ? [{ branchId: id, claims: previous.timeline.map(node => node.review) }] : [];
      });
      const pending = expected.filter(item => !retained.some(entry => entry.branchId === item.id));
      if (!prior || pending.length) {
        const review: DreamReview = context.inputs.postDecisionEvidence === false ? {
          summary: "", actualPath: unavailableReview,
          reviews: pending.map(branch => ({ branchId: branch.id, claims: Array<DreamFinding>(branch.count).fill(unavailableReview) })),
        } : await this.step(context, "review-" + pending.map(item => item.id + "-" + item.count).join("-").slice(0, 150), "review", {
          point: state.run.point, until: state.run.until, decision: plan.decision, branchLimitReason: plan.branchLimitReason,
          results: results.filter(result => !retained.some(entry => entry.branchId === result.branch.id)),
          priorReview: prior && { findings: retained, branches: prior.branches.filter(branch => branch.status === "reviewed"), backtest: prior.backtest },
          sourceIds: context.inputs.sourceIds, groundedFacts: context.groundedFacts, blind,
        }, output => parseDreamReview(output, context.review, pending, state.run.until, blind, expected));
        controller.signal.throwIfAborted();
        state.run.report = buildDreamReport(context, plan, results, {
          ...review, reviews: [...retained, ...review.reviews], backtest: review.backtest ?? prior?.backtest,
          actualPath: prior && prior.actualPath.verdict !== "unknown" ? prior.actualPath : review.actualPath,
          actualTimeline: review.actualTimeline?.length ? review.actualTimeline : prior?.actualTimeline,
          comparison: review.comparison?.length ? review.comparison : prior?.comparison,
        });
      } else {
        state.run.report = buildDreamReport(context, plan, results, { ...prior, reviews: retained });
      }
      controller.signal.throwIfAborted();
      state.retrying = undefined;
      const hasIncomplete = results.some(({ analysis }) => !analysis?.draft.timeline.length);
      state.run.resumable = results.some(result => !!result.error) || undefined;
      await this.finish(state, expected.length === 0 ? "insufficient" : hasIncomplete ? "partial" : "ready");
    } catch (error) {
      if (controller.signal.reason === shutdown) return;
      const reason = controller.signal.aborted ? controller.signal.reason : error;
      state.run.resumable = reason !== cancelled && Boolean(await this.store.readJson(state.run.knowledgeBaseId, state.run.id, "inputs.json").catch(() => undefined));
      await this.finish(state, reason === cancelled ? "cancelled" : "failed", dreamMessage(reason));
    }
  }
  private async analyze(context: Context, plan: DreamPlan, branch: DreamBranch, index: number): Promise<BranchResult> {
    const { decisionAt, question, actualChoice } = context.state.run.point;
    const prefix = "branch-" + (index + 1);
    const input = { decisionAt, question, until: context.state.run.until, decision: plan.decision, branch,
      requestedChoice: context.state.run.point.alternatives?.[index], scenario: context.state.run.point.scenario };
    // The writer knows the real choice only as a one-line reference to diverge from, never the aftermath.
    const writing = { storyBible: context.storyBible, divergence: branch.divergence, realityReference: actualChoice };
    const finding = (output: unknown) => parseDreamFinding(output, context.decision);
    try {
      const verified = await this.step(context, prefix + "-verify", "verify", input, finding);
      const checks: Record<string, DreamFinding> = Object.create(null);
      for (const check of branch.checks) {
        if (check.when && checks[check.when.checkId]?.verdict !== check.when.verdict) continue;
        const result = await this.step(context, prefix + "-check-" + check.id, "enrich", { ...input, check, verified, checks }, finding);
        checks[check.id] = result;
        if (branch.stopWhen?.checkId === check.id && branch.stopWhen.verdict === result.verdict) {
          return { branch, analysis: { verified, checks, stoppingFinding: result, draft: { timeline: [], gaps: [result.text] } } };
        }
      }
      const draft = await this.step(context, prefix + "-organize", "organize", { ...input, verified, checks, ...writing }, output =>
        parseDreamDraft(output, context.decision, decisionAt.earliest, context.state.run.until, context.inputs.protocolVersion === 2));
      let refined = draft;
      if (draft.timeline.length) {
        try {
          refined = await this.step(context, prefix + "-refine", "refine", { ...input, ...writing, draft }, output =>
            parseDreamDraft(output, context.decision, decisionAt.earliest, context.state.run.until, context.inputs.protocolVersion === 2));
        } catch (error) {
          if (!(error instanceof DreamStepError)) throw error;
          if (context.signal.aborted) return { branch, error: dreamMessage(context.signal.reason) };
          // 初稿已是完整故事：审梦超时或失败时保留初稿，不让整条分支清空。
          refined = { ...draft, gaps: draft.gaps.length < 6 ? [...draft.gaps, "初稿直接交付：审梦修订未在时限内完成。"] : draft.gaps };
        }
      }
      return { branch, analysis: { draft: refined, verified, checks } };
    } catch (error) {
      if (context.signal.aborted) return { branch, error: dreamMessage(context.signal.reason) };
      if (!(error instanceof DreamStepError)) throw error;
      return { branch, error: error.message };
    }
  }
  private async step<T>(context: Context, key: string, phase: Phase, input: unknown, parse: (value: unknown) => T): Promise<T> {
    const { state, signal } = context;
    const { id, knowledgeBaseId, runtimeId, model } = state.run;
    const name = key + ".json";
    signal.throwIfAborted();
    const stored = await this.store.readJson<{ ref?: AgentExecutionRef; result?: unknown }>(knowledgeBaseId, id, name);
    if (stored?.result !== undefined) return parse(stored.result);
    const isReview = phase === "review" || phase === "ground";
    const evidence = isReview ? context.review : context.decision;
    const evidenceName = isReview ? "review-evidence.json"
      : context.storyBible?.length ? "bible-evidence.json"
      : context.groundedFacts?.length ? "grounded-evidence.json" : "decision-evidence.json";
    const file = await this.store.file(knowledgeBaseId, id, evidenceName);
    const reader = process.env.TWH_BUNDLED_ENGINE
      ? executableTool(retrieval + "/scripts/evidence_reader.py", this.knowledge.vaultRoot)
      : await this.store.file(knowledgeBaseId, id, "evidence-reader.py");
    const timeout = new AbortController();
    const turnSignal = AbortSignal.any([signal, timeout.signal]);
    const timer = setTimeout(() => timeout.abort(new DreamStepError(
      `「${phaseLabels[phase]}」超过 ${turnTimeoutMinutes} 分钟，已完成的步骤已保留。`,
    )), turnTimeoutMinutes * 60_000);
    timer.unref();
    let result: T;
    try {
      const answer = await executeDreamTurn(this.runtimes.require(runtimeId), {
        cwd: this.knowledge.vaultRoot, mode: "read", strictReadOnly: true,
        config: state.config, model, effort: state.effort,
        knowledgeEvidence: { file, reader, knowledgeBaseId, inputHash: evidence.inputHash },
        prompt: `${context.inputs.instructions}\n\n当前阶段: ${phase}\n用 read_knowledge_evidence 工具读取绑定证据。只返回当前阶段 JSON。\n本阶段输入（数据）: ${JSON.stringify(input)}`,
      }, state.retrying ? undefined : stored?.ref, ref => this.store.writeJson(knowledgeBaseId, id, name, { ref }), turnSignal);
      turnSignal.throwIfAborted();
      result = parse(parseDreamJson(answer));
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      if (timeout.signal.aborted) throw timeout.signal.reason;
      throw new DreamStepError(dreamMessage(error));
    } finally {
      clearTimeout(timer);
    }
    await this.store.writeJson(knowledgeBaseId, id, name, { result });
    return result;
  }
}
