import type { FastifyInstance } from "fastify";
import type { KnowledgeRuntime } from "../runtime/knowledge-runtime.js";
import type { AgentRuntimeDescriptor } from "@the-way-here/shared";
import { registerKnowledgeBaseRoutes } from "./knowledge-base-routes.js";
import { registerPageRoutes } from "./page-routes.js";
import { registerCaptureRoutes } from "./capture-routes.js";
import { registerSkillRoutes } from "./skill-routes.js";
import { registerViewRoutes } from "./view-routes.js";

export type ContentRouteServices = {
  /** 每个运行方式能不能用，不等模型列表。读知识库信息是打开应用的第一步，不能等 Codex 那份要联网的列表。 */
  runtimeStatus: () => Promise<AgentRuntimeDescriptor[]>;
  hasActiveKnowledgeBaseRun: (knowledgeBaseId: string) => Promise<boolean>;
};

/** Compose content APIs shared by the HTTP host and the private desktop host. */
export function registerContentRoutes(app: FastifyInstance, knowledge: KnowledgeRuntime, services: ContentRouteServices): void {
  registerKnowledgeBaseRoutes(app, knowledge, services.runtimeStatus, services.hasActiveKnowledgeBaseRun);
  registerPageRoutes(app, knowledge, services.hasActiveKnowledgeBaseRun);
  registerCaptureRoutes(app, knowledge, services.hasActiveKnowledgeBaseRun);
  registerSkillRoutes(app, knowledge);
  registerViewRoutes(app, knowledge);
}
