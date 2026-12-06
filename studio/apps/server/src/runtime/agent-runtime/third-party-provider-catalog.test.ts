import type { AgentProviderProtocol, AgentReasoningEffort } from "@the-way-here/shared";
import { clampThinkingLevel, getSupportedThinkingLevels, type Context, type ModelThinkingLevel, type ThinkingLevel } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { PiModelCatalog } from "./pi/pi-model-catalog.js";
import { describe, expect, it } from "vitest";
import {
  defaultThirdPartySelection,
  findThirdPartySelection,
  inferThirdPartySelection,
  legacyThirdPartySelection,
  listThirdPartyProviderPresets,
  piProviderFromPreset,
  resolveStoredThirdPartySelection,
  retiredModelSuccessors,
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

  it("advertises the zhipu Coding Plan endpoint in the preset description", () => {
    const zhipu = listThirdPartyProviderPresets().find((provider) => provider.id === "zhipu");
    expect(zhipu?.description).toBe("智谱 Coding Plan 专用端点，需订阅套餐");
  });

  it("keeps official endpoints behind the catalog seam", () => {
    expect(piProviderFromPreset("deepseek", "deepseek-v4-pro", "key")?.baseUrl).toBe("https://api.deepseek.com");
    expect(piProviderFromPreset("zhipu", "glm-5.4", "key")?.baseUrl).toBe("https://open.bigmodel.cn/api/coding/paas/v4");
    expect(piProviderFromPreset("qwen", "qwen4-max", "key")?.baseUrl).toBe("https://dashscope.aliyuncs.com/compatible-mode/v1");
    expect(piProviderFromPreset("kimi", "kimi-k3", "key")?.baseUrl).toBe("https://api.moonshot.cn/v1");
    expect(piProviderFromPreset("minimax", "MiniMax-M4", "key")?.baseUrl).toBe("https://api.minimaxi.com/v1");
  });

  it("recognises former zhipu endpoints as zhipu without sending requests to them", () => {
    for (const baseUrl of ["https://open.bigmodel.cn/api/coding/paas/v4", "https://open.bigmodel.cn/api/paas/v4"]) {
      expect(inferThirdPartySelection("openai-completions", baseUrl, "glm-5.2").providerId, baseUrl).toBe("zhipu");
      expect(legacyThirdPartySelection("openai-completions", baseUrl, "glm-5.2").providerId, baseUrl).toBe("zhipu");
    }
    expect(inferThirdPartySelection("openai-completions", "https://example.invalid/api/v1", "glm-5.2").providerId).toBe("deepseek");
    expect(legacyThirdPartySelection("openai-completions", "https://example.invalid/api/v1", "glm-5.2").providerId).toBe("deepseek");
  });

  it("sends zhipu requests to the Coding Plan endpoint for every zhipu model", async () => {
    for (const modelId of ["glm-5.4", "glm-5.3", "glm-5.3-flash"]) {
      const { url } = await captureRequestBody("zhipu", modelId, "high");
      expect(url, modelId).toBe("https://open.bigmodel.cn/api/coding/paas/v4/chat/completions");
    }
  });

  it("has a valid default model and reasoning effort", () => {
    const selection = defaultThirdPartySelection();
    const resolved = findThirdPartySelection(selection.providerId, selection.model);

    expect(resolved).toBeDefined();
    expect(resolved?.model.supportedReasoningEfforts).toContain(selection.effort);
  });

  it("derives supported efforts from the thinking level map and preserves every level", () => {
    for (const provider of listThirdPartyProviderPresets()) {
      for (const entry of provider.models) {
        const catalog = new PiModelCatalog([piProviderFromPreset(provider.id, entry.id, "key")!]);
        const model = catalog.get(`global-third-party/${entry.id}`);
        expect(model, entry.id).toBeDefined();
        expect(getSupportedThinkingLevels(model!), `${entry.id}`).toEqual(entry.supportedReasoningEfforts);
        for (const level of entry.supportedReasoningEfforts) {
          expect(clampThinkingLevel(model!, level as ModelThinkingLevel), `${entry.id} ${level}`).toBe(level);
        }
      }
    }
  });

  it("maps every retired model to a successor inside the same vendor", () => {
    const presets = listThirdPartyProviderPresets();
    for (const [retired, successor] of Object.entries(retiredModelSuccessors)) {
      const owner = presets.find((provider) => provider.models.some((entry) => entry.id === successor));
      expect(owner, `${retired} -> ${successor}`).toBeDefined();
      const resolved = resolveStoredThirdPartySelection(owner!.id, retired, "high");
      expect(resolved.providerId, retired).toBe(owner!.id);
      expect(resolved.model, retired).toBe(successor);
    }
  });

  it("delivers every advertised thinking level verbatim in the provider request body", async () => {
    for (const provider of listThirdPartyProviderPresets()) {
      for (const entry of provider.models) {
        const model = findThirdPartySelection(provider.id, entry.id)?.model;
        const compat = model?.compat;
        const explicitEffortSupport = compat && "supportsReasoningEffort" in compat ? (compat as { supportsReasoningEffort?: boolean }).supportsReasoningEffort : undefined;
        if (explicitEffortSupport === false) continue;
        for (const level of entry.supportedReasoningEfforts) {
          if (level === "off") continue;
          const { body } = await captureRequestBody(provider.id, entry.id, level);
          expect(effortInBody(body), `${provider.id}/${entry.id} ${level}`).toBe(level);
        }
      }
    }
  });

  it("speaks the zhipu contract for glm-5.4 thinking and tool stream", async () => {
    expect(findThirdPartySelection("zhipu", "glm-5.4")?.model.supportedReasoningEfforts).toEqual(["low", "high", "max"]);
    for (const level of ["low", "high", "max"] as const) {
      const { body } = await captureRequestBody("zhipu", "glm-5.4", level);
      expect(body.thinking, `glm-5.4 ${level}`).toEqual({ type: "enabled", clear_thinking: false });
      expect(body.reasoning_effort, `glm-5.4 ${level}`).toBe(level);
    }
    const { body: withTools } = await captureRequestBody("zhipu", "glm-5.4", "high", true);
    expect(withTools.tool_stream).toBe(true);
  });

  it("speaks the deepseek contract for deepseek-flash", async () => {
    expect(findThirdPartySelection("deepseek", "deepseek-flash")?.model.supportedReasoningEfforts).toEqual(["off", "low", "high", "max"]);
    const { body: off } = await captureRequestBody("deepseek", "deepseek-flash", "off");
    expect(off.thinking).toEqual({ type: "disabled" });
    const { body: max } = await captureRequestBody("deepseek", "deepseek-flash", "max");
    expect(max.thinking).toEqual({ type: "enabled" });
    expect(max.reasoning_effort).toBe("max");
  });

  it("speaks the qwen contract for qwen4-max and qwen3.7-plus", async () => {
    const { body: off } = await captureRequestBody("qwen", "qwen4-max", "off");
    expect(off.enable_thinking).toBe(false);
    expect("reasoning_effort" in off).toBe(false);
    const { body: xhigh } = await captureRequestBody("qwen", "qwen4-max", "xhigh");
    expect(xhigh.enable_thinking).toBe(true);
    expect(xhigh.reasoning_effort).toBe("xhigh");
    for (const level of ["off", "high"] as const) {
      const { body } = await captureRequestBody("qwen", "qwen3.7-plus", level);
      expect("reasoning_effort" in body, `qwen3.7-plus ${level}`).toBe(false);
    }
  });

  it("speaks the kimi contract for kimi-k3.1-pro", async () => {
    for (const level of ["low", "high", "max"] as const) {
      const { body } = await captureRequestBody("kimi", "kimi-k3.1-pro", level);
      expect(body.reasoning_effort, `kimi-k3.1-pro ${level}`).toBe(level);
    }
  });

  it("speaks the MiniMax contract for MiniMax-M4", async () => {
    expect(findThirdPartySelection("minimax", "MiniMax-M4")?.model.supportedReasoningEfforts).not.toContain("off");
    const { body: max } = await captureRequestBody("minimax", "MiniMax-M4", "max");
    expect(max.reasoning_effort).toBe("max");
  });

  it("speaks the OpenAI responses contract for gpt-6.2-astra and gpt-6-luna", async () => {
    const { body: max } = await captureRequestBody("openai", "gpt-6.2-astra", "max");
    expect(effortInBody(max)).toBe("max");
    const { body: off } = await captureRequestBody("openai", "gpt-6-luna", "off");
    expect(effortInBody(off)).toBe("none");
  });

  it("speaks the anthropic contract for claude-opus-5-5 adaptive thinking", async () => {
    for (const level of ["low", "high", "max"] as const) {
      const { body } = await captureRequestBody("anthropic", "claude-opus-5-5", level);
      expect(body.thinking, `claude-opus-5-5 ${level}`).toMatchObject({ type: "adaptive" });
      expect(effortInBody(body), `claude-opus-5-5 ${level}`).toBe(level);
    }
  });
});

function effortInBody(body: Record<string, unknown>): string | undefined {
  const reasoning = body.reasoning as { effort?: string } | undefined;
  const outputConfig = body.output_config as { effort?: string } | undefined;
  return typeof body.reasoning_effort === "string" ? body.reasoning_effort : reasoning?.effort ?? outputConfig?.effort;
}

async function captureRequestBody(providerId: string, modelId: string, level: AgentReasoningEffort, withTools = false): Promise<{ body: Record<string, unknown>; url: string | undefined }> {
  const providerConfig = piProviderFromPreset(providerId, modelId, "test-key");
  expect(providerConfig, `${providerId}/${modelId}`).toBeDefined();
  const catalog = new PiModelCatalog([providerConfig!]);
  const model = catalog.get(`global-third-party/${modelId}`);
  expect(model, modelId).toBeDefined();
  let body: unknown;
  let url: string | undefined;
  const fetch: typeof globalThis.fetch = async (requestUrl, init) => {
    url = String(requestUrl);
    body = JSON.parse(String(init?.body));
    return sseReply(providerConfig!.protocol);
  };
  const tools = [{ name: "lookup", description: "d", parameters: Type.Object({ q: Type.String() }) }];
  const context: Context = { messages: [{ role: "user", content: "hi", timestamp: Date.now() }], ...(withTools ? { tools } : {}) };
  const stream = catalog.models.streamSimple(model!, context, {
    apiKey: "test-key",
    reasoning: level as ThinkingLevel,
    fetch,
    onPayload: (payload) => { body = payload; },
  });
  for await (const _event of stream) { /* drain */ }
  expect(body, `${providerId}/${modelId} ${level}`).toBeTypeOf("object");
  return { body: body as Record<string, unknown>, url };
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
