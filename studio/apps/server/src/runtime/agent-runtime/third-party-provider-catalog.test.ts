import type { AgentProviderProtocol, AgentReasoningEffort } from "@the-way-here/shared";
import type { ThinkingLevel } from "@earendil-works/pi-ai";
import { PiModelCatalog } from "./pi/pi-model-catalog.js";
import { describe, expect, it } from "vitest";
import {
  defaultThirdPartySelection,
  findThirdPartySelection,
  listThirdPartyProviderPresets,
  piProviderFromPreset,
} from "./third-party-provider-catalog.js";

describe("third-party provider catalog", () => {
  it("publishes curated Chinese and international model vendors without exposing endpoints", () => {
    const presets = listThirdPartyProviderPresets();

    expect(presets.map((provider) => provider.id)).toEqual([
      "deepseek", "zhipu", "qwen", "kimi", "minimax", "openai", "anthropic",
    ]);
    expect(JSON.stringify(presets)).not.toContain("baseUrl");
    expect(presets.every((provider) => provider.models.length > 0)).toBe(true);
  });

  it("keeps official endpoints behind the catalog seam", () => {
    expect(piProviderFromPreset("deepseek", "deepseek-v4-pro", "key")?.baseUrl).toBe("https://api.deepseek.com");
    expect(piProviderFromPreset("zhipu", "glm-5.2", "key")?.baseUrl).toBe("https://open.bigmodel.cn/api/paas/v4");
    expect(piProviderFromPreset("qwen", "qwen3.8-max", "key")?.baseUrl).toBe("https://dashscope.aliyuncs.com/compatible-mode/v1");
    expect(piProviderFromPreset("kimi", "kimi-k3", "key")?.baseUrl).toBe("https://api.moonshot.cn/v1");
    expect(piProviderFromPreset("minimax", "MiniMax-M2.7", "key")?.baseUrl).toBe("https://api.minimaxi.com/v1");
  });

  it("has a valid default model and reasoning effort", () => {
    const selection = defaultThirdPartySelection();
    const resolved = findThirdPartySelection(selection.providerId, selection.model);

    expect(resolved).toBeDefined();
    expect(resolved?.model.supportedReasoningEfforts).toContain(selection.effort);
  });

  it("delivers every advertised thinking level verbatim in the provider request body", async () => {
    for (const provider of listThirdPartyProviderPresets()) {
      for (const entry of provider.models) {
        for (const level of entry.supportedReasoningEfforts) {
          if (level === "off") continue;
          const body = await captureRequestBody(provider.id, entry.id, level);
          expect(effortInBody(body), `${provider.id}/${entry.id} ${level}`).toBe(level);
        }
      }
    }
  });
});

function effortInBody(body: Record<string, unknown>): string | undefined {
  const reasoning = body.reasoning as { effort?: string } | undefined;
  const outputConfig = body.output_config as { effort?: string } | undefined;
  return typeof body.reasoning_effort === "string" ? body.reasoning_effort : reasoning?.effort ?? outputConfig?.effort;
}

async function captureRequestBody(providerId: string, modelId: string, level: AgentReasoningEffort): Promise<Record<string, unknown>> {
  const providerConfig = piProviderFromPreset(providerId, modelId, "test-key");
  expect(providerConfig, `${providerId}/${modelId}`).toBeDefined();
  const catalog = new PiModelCatalog([providerConfig!]);
  const model = catalog.get(`global-third-party/${modelId}`);
  expect(model, modelId).toBeDefined();
  let body: unknown;
  const fetch: typeof globalThis.fetch = async (_url, init) => {
    body = JSON.parse(String(init?.body));
    return sseReply(providerConfig!.protocol);
  };
  const stream = catalog.models.streamSimple(model!, { messages: [{ role: "user", content: "hi", timestamp: Date.now() }] }, {
    apiKey: "test-key",
    reasoning: level as ThinkingLevel,
    fetch,
    onPayload: (payload) => { body = payload; },
  });
  for await (const _event of stream) { /* drain */ }
  expect(body, `${providerId}/${modelId} ${level}`).toBeTypeOf("object");
  return body as Record<string, unknown>;
}

function sseReply(protocol: AgentProviderProtocol): Response {
  const events = protocol === "openai-completions"
    ? [
      'data: {"id":"c1","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"role":"assistant","content":"ok"},"finish_reason":null}]}',
      'data: {"id":"c1","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}',
      "data: [DONE]",
    ]
    : protocol === "anthropic-messages"
      ? [
        'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","model":"m","content":[],"stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":1}}}',
        'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}',
        'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":1}}',
        'event: message_stop\ndata: {"type":"message_stop"}',
      ]
      : [
        'event: response.created\ndata: {"type":"response.created","response":{"id":"r1","object":"response","created_at":1,"status":"in_progress","model":"m","output":[]}}',
        'event: response.output_item.added\ndata: {"type":"response.output_item.added","output_index":0,"item":{"id":"m1","type":"message","role":"assistant","status":"in_progress","content":[]}}',
        'event: response.content_part.added\ndata: {"type":"response.content_part.added","item_id":"m1","output_index":0,"content_index":0,"part":{"type":"output_text","text":"","annotations":[]}}',
        'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","item_id":"m1","output_index":0,"content_index":0,"delta":"ok"}',
        'event: response.output_text.done\ndata: {"type":"response.output_text.done","item_id":"m1","output_index":0,"content_index":0,"text":"ok"}',
        'event: response.content_part.done\ndata: {"type":"response.content_part.done","item_id":"m1","output_index":0,"content_index":0,"part":{"type":"output_text","text":"ok","annotations":[]}}',
        'event: response.output_item.done\ndata: {"type":"response.output_item.done","output_index":0,"item":{"id":"m1","type":"message","role":"assistant","status":"completed","content":[{"type":"output_text","text":"ok","annotations":[]}]}}',
        'event: response.completed\ndata: {"type":"response.completed","response":{"id":"r1","object":"response","created_at":1,"status":"completed","model":"m","output":[],"usage":{"input_tokens":1,"output_tokens":1,"total_tokens":2}}}',
      ];
  return new Response(new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();
      for (const event of events) controller.enqueue(encoder.encode(`${event}\n\n`));
      controller.close();
    },
  }), { status: 200, headers: { "content-type": "text/event-stream" } });
}
