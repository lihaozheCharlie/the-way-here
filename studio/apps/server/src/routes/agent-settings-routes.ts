import type { FastifyInstance } from "fastify";
import type { UpdateAgentGlobalSettings } from "@the-way-here/shared";
import type { AgentRuntimeSettings } from "../runtime/agent-runtime/types.js";
import type { StudioEvents } from "../runtime/studio-events.js";
import { AgentSettingsValidationError } from "../runtime/agent-runtime/agent-settings-store.js";

export function registerAgentSettingsRoutes(app: FastifyInstance, settings: AgentRuntimeSettings, events: StudioEvents): void {
  app.get("/api/distribution", async () => ({ operator: process.env.TWH_OPERATOR || undefined, privacyPolicyUrl: process.env.TWH_PRIVACY_URL || undefined, supportUrl: process.env.TWH_SUPPORT_URL || undefined }));
  // 目录不等任何模型列表（打开应用就要它）。带 models=<运行方式> 时把那一种的模型取全再给，形状不变。
  app.get<{ Querystring: { refresh?: string; models?: string } }>("/api/agent-runtimes", async (request, reply) => {
    const wanted = request.query.models;
    if (wanted !== undefined && wanted !== "codex" && wanted !== "pi") return reply.code(400).send({ error: "未知的 AI 运行方式" });
    if (request.query.refresh === "1") await settings.catalog(true);
    if (wanted) await settings.models(wanted);
    return settings.catalog();
  });
  app.get("/api/agent-models", async () => (await settings.catalog()).flatMap((runtime) => runtime.models));
  app.get("/api/agent-provider-presets", async () => settings.providerPresets());
  app.get("/api/agent-settings", async () => settings.settings());
  app.put<{ Body: UpdateAgentGlobalSettings }>("/api/agent-settings", async (request, reply) => {
    try {
      const updated = await settings.updateSettings(request.body);
      events.broadcast("agent-settings", updated);
      return updated;
    } catch (error) {
      if (error instanceof AgentSettingsValidationError) return reply.code(400).send({ error: error.message });
      throw error;
    }
  });
}
