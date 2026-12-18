import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { KnowledgeRuntime } from "../runtime/knowledge-runtime.js";
import { iphoneSharedContainer } from "../runtime/phone-captures.js";
import type { AgentRuntimeDescriptor } from "@the-way-here/shared";
import { storagePolicy } from "../services/storage-policy.js";
import { CompanionshipStore } from "../runtime/companionship-store.js";
import { KnowledgeBaseRequestError, externalKnowledgeBaseIds, listSharedLocationKnowledgeBases, planExistingKnowledgeBase } from "../modules/knowledge-bases/knowledge-base-manager.js";

export type KnowledgeBaseRouteServices = {
  runtimeCatalog: () => Promise<AgentRuntimeDescriptor[]>;
  /** 全局设置里选的那一种运行方式现在能不能用。 */
  agentAvailable: () => Promise<boolean>;
  hasActiveKnowledgeBaseRun: (knowledgeBaseId: string) => Promise<boolean>;
};

export function registerKnowledgeBaseRoutes(app: FastifyInstance, knowledge: KnowledgeRuntime, services: KnowledgeBaseRouteServices): void {
  app.get("/api/storage/policy", async () => storagePolicy(knowledge.vaultRoot, knowledge.index.config));
  app.get("/api/health", async () => ({ ok: true, vaultRoot: knowledge.vaultRoot, indexedAt: knowledge.index.lastIndexedAt }));
  const companionship = new CompanionshipStore(knowledge.vaultRoot);
  app.get("/api/vault", async () => {
    const vault = await knowledge.vaultInfo();
    const [runtimes, agentAvailable, companionshipStartedAt, externalKnowledgeBases] = await Promise.all([
      services.runtimeCatalog(), services.agentAvailable(), companionship.startedAt(vault.knowledgeBaseId), externalKnowledgeBaseIds(knowledge.vaultRoot),
    ]);
    // Libraries outside the workspace live in a folder other devices may share.
    // 「AI 能不能用」看的是用户选中的那一种，不是机器上有哪一种能用：没选 Codex 的人，装着 Codex 也不算配好了。
    return { ...vault, externalKnowledgeBases, runtimes, agentAvailable, companionshipStartedAt };
  });
  app.post<{ Body: { name?: string } }>("/api/vault", async (request, reply) => {
    try {
      const created = await knowledge.createKnowledgeBase(request.body?.name);
      return reply.code(201).send({ ...created, knowledgeBaseId: created.id });
    } catch (error) {
      if (error instanceof KnowledgeBaseRequestError) return reply.code(error.statusCode).send({ error: error.message });
      throw error;
    }
  });
  // Each library the iPhone created has its own folder in the Documents of its iCloud container, which only macOS has.
  app.get("/api/storage/shared-libraries", async () => ({
    libraries: process.platform === "darwin" ? await listSharedLocationKnowledgeBases(knowledge.vaultRoot, path.join(iphoneSharedContainer(), "Documents")) : [],
  }));
  app.get<{ Querystring: { destination?: string } }>("/api/storage/open-plan", async (request, reply) => {
    try { return await planExistingKnowledgeBase(knowledge.vaultRoot, request.query.destination); }
    catch (error) { if (error instanceof KnowledgeBaseRequestError) return reply.code(error.statusCode).send({ error: error.message }); throw error; }
  });
  app.post<{ Body: { destination?: unknown; confirmed?: unknown } }>("/api/vault/open", async (request, reply) => {
    if (request.body?.confirmed !== true) return reply.code(400).send({ error: "请确认打开这个知识库后重试" });
    // Runs stay bound to the library they started with; opening still waits for a quiet app.
    for (const { id } of knowledge.index.config.knowledgeBases) {
      if (await services.hasActiveKnowledgeBaseRun(id)) return reply.code(409).send({ error: "仍有任务正在进行，请先完成或取消再打开其他知识库" });
    }
    try { return await knowledge.openExistingKnowledgeBase(request.body?.destination); }
    catch (error) { if (error instanceof KnowledgeBaseRequestError) return reply.code(error.statusCode).send({ error: error.message }); throw error; }
  });
  app.patch<{ Params: { knowledgeBaseId: string }; Body: { name?: unknown } }>("/api/vault/:knowledgeBaseId", async (request, reply) => {
    try { return await knowledge.renameKnowledgeBase(request.params.knowledgeBaseId, request.body?.name); }
    catch (error) { if (error instanceof KnowledgeBaseRequestError) return reply.code(error.statusCode).send({ error:error.message }); throw error; }
  });
  app.delete<{ Params: { knowledgeBaseId: string } }>("/api/vault/:knowledgeBaseId", async (request, reply) => {
    const id = request.params.knowledgeBaseId;
    try {
      // 只有登记过的知识库才可能有任务在跑；其余的 id 交给删除自己去回答 ID 无效、不存在或是演示库。
      if (knowledge.index.config.knowledgeBases.some((base) => base.id === id) && await services.hasActiveKnowledgeBaseRun(id)) return reply.code(409).send({ error: "这个知识库还有 Agent 任务正在运行，请结束任务后再删除" });
      return await knowledge.deleteKnowledgeBase(id);
    } catch (error) {
      if (error instanceof KnowledgeBaseRequestError) return reply.code(error.statusCode).send({ error: error.message });
      throw error;
    }
  });
  app.post<{ Body: { knowledgeBaseId?: unknown } }>("/api/vault/select", async (request, reply) => {
    const requested = request.body?.knowledgeBaseId;
    const nextId = typeof requested === "string" ? requested.trim() : "";
    if (!nextId) return reply.code(400).send({ error: "请选择要打开的知识库" });
    try {
      await knowledge.activate(nextId);
      return { ok: true, knowledgeBaseId: knowledge.index.config.knowledgeBaseId };
    } catch (error: any) {
      return reply.code(404).send({ error: error.message || "知识库不存在" });
    }
  });
}
