import type { FastifyInstance, FastifyReply } from "fastify";
import type { KnowledgeRuntime } from "../runtime/knowledge-runtime.js";
import type { PhoneCaptures } from "../runtime/phone-captures.js";
import { KnowledgeBaseRequestError } from "../modules/knowledge-bases/knowledge-base-manager.js";

export function registerPhoneCaptureRoutes(app: FastifyInstance, knowledge: KnowledgeRuntime, captures: PhoneCaptures) {
  app.get("/api/phone-captures", () => captures.status());
  app.put<{ Body: { knowledgeBaseId?: unknown; autoBuild?: unknown } }>("/api/phone-captures", (request, reply) => guard(reply, async () => {
    if (request.body?.knowledgeBaseId !== knowledge.index.config.knowledgeBaseId) throw new KnowledgeBaseRequestError(409, "知识库已切换，请刷新后重试");
    return captures.setAutoBuild(request.body.autoBuild);
  }));
}

/** Knowledge-base errors become status codes here; anything else is a server failure. */
async function guard(reply: FastifyReply, operation: () => Promise<unknown>) {
  try { return await operation(); }
  catch (error) {
    if (error instanceof KnowledgeBaseRequestError) return reply.code(error.statusCode).send({ error: error.message });
    throw error;
  }
}
