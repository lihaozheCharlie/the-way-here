import { SourceConnections } from "./runtime/source-connections.js";
import { registerSourceConnectionRoutes } from "./routes/source-connection-routes.js";
import { PhoneCaptures } from "./runtime/phone-captures.js";
import { registerPhoneCaptureRoutes } from "./routes/phone-capture-routes.js";
import { DreamService } from "./runtime/dreams/dream-service.js";
import { registerDreamRoutes } from "./routes/dream-routes.js";
import { PredictionService } from "./runtime/prediction-service.js";
import { registerPredictionRoutes } from "./routes/prediction-routes.js";
import { registerAgentSettingsRoutes } from "./routes/agent-settings-routes.js";
import { registerStorageRoutes } from "./routes/storage-routes.js";
import Fastify, { type FastifyError, type FastifyInstance } from "fastify";
import { registerContentRoutes } from "./routes/content-routes.js";
import { registerImportRoutes } from "./routes/import-routes.js";
import { registerRunRoutes } from "./routes/run-routes.js";
import { registerPhotoMemoryRoutes } from "./routes/photo-memory-routes.js";
import { ImportStore } from "./modules/imports/import-store.js";
import { AgentRuntimeRegistry } from "./runtime/agent-runtime/registry.js";
import { KnowledgeRuntime } from "./runtime/knowledge-runtime.js";
import { RunCoordinator } from "./runtime/run-coordinator.js";

export type StudioApplicationOptions = {
  vaultRoot: string;
  knowledgeBaseId?: string;
  /** 关掉请求日志，给要起真实装配的测试用。 */
  log?: boolean;
};

export class StudioApplication {
  private constructor(
    readonly app: FastifyInstance,
    private readonly knowledge: KnowledgeRuntime,
    private readonly runs: RunCoordinator,
    private readonly sourceConnections: SourceConnections,
    private readonly phoneCaptures: PhoneCaptures,
    private readonly predictions: PredictionService,
    private readonly dreams: DreamService,
  ) {}

  static async create(options: StudioApplicationOptions): Promise<StudioApplication> {
    const app = Fastify({ logger: options.log !== false, bodyLimit: 2 * 1024 * 1024 });
    // 各个服务抛出的请求错误带着自己的状态码。处理函数没接住时也把原因原样回给界面（界面只读 error），
    // 不让它落成 Fastify 默认的 {statusCode, error, message}；Fastify 自己的错误（带 code）和意外的异常照旧。
    app.setErrorHandler<FastifyError>((error, _request, reply) => {
      if (typeof error.statusCode === "number" && error.statusCode >= 400 && !error.code) return reply.code(error.statusCode).send({ error: error.message });
      reply.send(error);
    });
    const knowledge = await KnowledgeRuntime.create(options.vaultRoot, options.knowledgeBaseId);
    // 查询参数在这个服务里都是单值。同一个参数出现两次会被解析成数组，各处按字符串读就会崩，所以在校验这一步统一拒掉。
    app.addHook("preValidation", async (request, reply) => {
      for (const [key, value] of Object.entries(request.query as Record<string, unknown>)) if (Array.isArray(value)) return reply.code(400).send({ error: `查询参数 ${key} 只能出现一次` });
    });
    app.addHook("onRequest", async (request, reply) => {
      const expected = request.headers["x-twh-knowledge-base"];
      const contentWrite = !["GET", "HEAD", "OPTIONS"].includes(request.method) && !/^\/api\/(?:vault|agent-)/.test(request.url);
      if (contentWrite && expected && expected !== knowledge.index.config.knowledgeBaseId) return reply.code(409).send({ error: "知识库已切换，请重新打开页面后再修改；原草稿尚未写入其他知识库。" });
    });
    const runtimes = await AgentRuntimeRegistry.create(knowledge.index.config.agents, knowledge.vaultRoot);
    const runs = new RunCoordinator(knowledge, runtimes, app.log);
    const predictions = new PredictionService(knowledge, runtimes, app.log);
    registerPredictionRoutes(app, knowledge, predictions);
    const dreams = new DreamService(knowledge, runtimes, app.log, undefined, id => runs.list(id));
    registerDreamRoutes(app, knowledge, dreams);
    // A deletion another device made arrives as a change in the content.
    knowledge.onLibraryChanged = (id) => { void dreams.honourDeletions(id); };
    const imports = new ImportStore(knowledge);
    registerContentRoutes(app, knowledge, {
      runtimeCatalog: () => runtimes.catalog(),
      agentAvailable: async () => (await runtimes.selected()).available,
      hasActiveKnowledgeBaseRun: async (id) => await runs.hasActiveKnowledgeBaseRun(id) || await predictions.hasActive(id) || await dreams.hasActive(id),
    });
    registerImportRoutes(app, imports, runs);
    registerRunRoutes(app, runs);
    const sourceConnections = new SourceConnections(knowledge, runs);
    registerSourceConnectionRoutes(app, knowledge, sourceConnections);
    const phoneCaptures = new PhoneCaptures(knowledge, runs, app.log);
    registerPhoneCaptureRoutes(app, knowledge, phoneCaptures);
    registerAgentSettingsRoutes(app, runtimes, knowledge.events);
    registerStorageRoutes(app, knowledge, {
      hasAnyActiveRuns: () => runs.hasAnyActiveRuns(),
      hasActiveKnowledgeBase: async (knowledgeBaseId) => await runs.hasActiveKnowledgeBaseRun(knowledgeBaseId) || await predictions.hasActive(knowledgeBaseId) || await dreams.hasActive(knowledgeBaseId),
    });
    registerPhotoMemoryRoutes(app, knowledge, runs);

    // A folder another device opens must describe its libraries even after an upgrade.
    await knowledge.refreshManifests();
    await predictions.reconcile();
    await dreams.reconcile();
    await runs.reconcile();
    await sourceConnections.start();
    await phoneCaptures.start();
    return new StudioApplication(app, knowledge, runs, sourceConnections, phoneCaptures, predictions, dreams);
  }

  connectEvents(request: import("fastify").FastifyRequest, reply: import("fastify").FastifyReply): void {
    this.knowledge.events.connect(request, reply);
  }

  subscribe(listener: (event: string, data: unknown) => void): () => void {
    return this.knowledge.events.subscribe(listener);
  }

  async close(): Promise<void> {
    await this.sourceConnections.close();
    await this.phoneCaptures.close();
    await this.dreams.close();
    this.predictions.close();
    this.runs.close();
    await this.knowledge.close();
    await this.app.close();
  }
}
