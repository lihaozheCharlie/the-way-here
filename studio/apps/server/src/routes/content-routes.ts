import type { FastifyInstance } from "fastify";
import type { KnowledgeRuntime } from "../runtime/knowledge-runtime.js";
import { registerKnowledgeBaseRoutes, type KnowledgeBaseRouteServices } from "./knowledge-base-routes.js";
import { registerPageRoutes } from "./page-routes.js";
import { registerCaptureRoutes } from "./capture-routes.js";
import { registerSkillRoutes } from "./skill-routes.js";
import { registerViewRoutes } from "./view-routes.js";

export type ContentRouteServices = KnowledgeBaseRouteServices;

/** Compose content APIs shared by the HTTP host and the private desktop host. */
export function registerContentRoutes(app: FastifyInstance, knowledge: KnowledgeRuntime, services: ContentRouteServices): void {
  registerKnowledgeBaseRoutes(app, knowledge, services);
  registerPageRoutes(app, knowledge, services.hasActiveKnowledgeBaseRun);
  registerCaptureRoutes(app, knowledge, services.hasActiveKnowledgeBaseRun);
  registerSkillRoutes(app, knowledge);
  registerViewRoutes(app, knowledge);
}
