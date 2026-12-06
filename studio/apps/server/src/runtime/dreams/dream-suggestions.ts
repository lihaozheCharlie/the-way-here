import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseDreamJson } from "@the-way-here/life-views";
import type { DreamStartInput } from "@the-way-here/shared";
import { buildDreamEvidence, parseRetrievalPolicy } from "@the-way-here/wiki-core";
import { executableTool } from "../../services/bundled-tools.js";
import type { AgentRuntimeProvider } from "../agent-runtime/types.js";
import type { KnowledgeRuntime } from "../knowledge-runtime.js";
import type { DreamStore } from "../../modules/dreams/dream-store.js";
import { DreamRuntimeError, dreamMessage } from "./dream-errors.js";
import { executeDreamTurn } from "./dream-execution.js";
import { retrieval } from "./dream-files.js";
import { checkDreamTopic, resolvePoint } from "./dream-points.js";

interface Dependencies {
  knowledge: KnowledgeRuntime;
  runtimes: AgentRuntimeProvider;
  store: DreamStore;
  log: { error: (error: unknown) => void };
}

export async function recommendChoices(input: DreamStartInput, signal: AbortSignal, { knowledge, runtimes, store, log }: Dependencies) {
  const { knowledgeBaseId } = input;
  const { index, config } = await knowledge.resolve(knowledgeBaseId);
  const point = await resolvePoint(store, input, index);
  checkDreamTopic(point);
  const root = knowledge.vaultRoot;
  const readerPath = process.env.TWH_BUNDLED_ENGINE
    ? executableTool(retrieval + "/scripts/evidence_reader.py", root)
    : path.join(root, retrieval, "scripts/evidence_reader.py");
  const [policy, reader, selection] = await Promise.all([
    readFile(path.join(root, retrieval, "references/source-policy.json"), "utf8"),
    readFile(readerPath, "utf8"),
    runtimes.resolve(input.runtimeId, undefined, undefined).catch(error => { throw new DreamRuntimeError(dreamMessage(error)); }),
  ]);
  signal.throwIfAborted();
  const pages = index.list().map(page => index.get(page.id)!);
  const { decision } = buildDreamEvidence(knowledgeBaseId, pages, point.decisionAt.earliest, parseRetrievalPolicy(JSON.parse(policy)), point);
  const id = randomUUID();
  try {
    await store.writeJson(knowledgeBaseId, id, "decision-evidence.json", decision);
    const file = await store.file(knowledgeBaseId, id, "decision-evidence.json");
    if (!process.env.TWH_BUNDLED_ENGINE) await store.write(knowledgeBaseId, id, "evidence-reader.py", reader);
    const data = {
      decisionAt: point.decisionAt, title: point.title, question: point.question,
      actualChoiceToExclude: point.actualChoice, scenario: point.scenario,
    };
    const answer = await executeDreamTurn(selection.runtime, {
      cwd: root, mode: "read", strictReadOnly: true, config, model: selection.model.id, effort: selection.effort,
      knowledgeEvidence: { file, reader: process.env.TWH_BUNDLED_ENGINE ? readerPath : await store.file(knowledgeBaseId, id, "evidence-reader.py"), knowledgeBaseId, inputHash: decision.inputHash },
      prompt: `当前阶段: recommend\n只用 read_knowledge_evidence 读取已封存的入梦时资料。为这个时刻提出两到三个实质不同、当时可能做的备选动作，能提两条就先给两条。标题只用于定位主题。actualChoiceToExclude 仅用来排除真实选择，scenario 是假设。没有记录的条件可设定，但不能写成当时确实发生过。直接给用户可勾选的动作短句，不推演后来。只返回 JSON {"suggestions":["..."]}。\n本阶段输入（数据）: ${JSON.stringify(data)}`,
    }, undefined, async () => {}, signal);
    const parsed = parseDreamJson(answer) as { suggestions?: unknown } | null;
    if (!Array.isArray(parsed?.suggestions) || parsed.suggestions.length > 3 ||
      parsed.suggestions.some(option => typeof option !== "string" || !option.trim() || option.length > 240)) {
      throw new Error("备选没有生成成功，请重试或自己添加一个假如");
    }
    return [...new Set((parsed.suggestions as string[]).map(option => option.trim()))].filter(option => option !== point.actualChoice);
  } catch (error) {
    throw new DreamRuntimeError(dreamMessage(error));
  } finally {
    await store.removeRunFiles(knowledgeBaseId, id).catch(error => log.error(error));
  }
}
