import { getSupportedThinkingLevels, type Api, type Model } from "@earendil-works/pi-ai";
import type {
  AgentProviderPreset,
  AgentProviderProtocol,
  AgentReasoningEffort,
} from "@the-way-here/shared";
import type { PiModelConfig, PiProviderConfig } from "./pi/pi-model-catalog.js";

const runtimeProviderId = "global-third-party";

type ProviderDefinition = {
  id: string;
  displayName: string;
  description: string;
  protocol: AgentProviderProtocol;
  baseUrl: string;
  formerBaseUrls?: string[];
  models: Array<PiModelConfig & {
    supportedReasoningEfforts: AgentReasoningEffort[];
    defaultReasoningEffort: AgentReasoningEffort;
    description?: string;
  }>;
};

export const retiredModelSuccessors: Record<string, string> = {
  "deepseek-v4-flash": "deepseek-flash",
  "glm-5.2": "glm-5.4",
  "glm-5.1": "glm-5.3",
  "glm-4.7-flash": "glm-5.3-flash",
  "qwen3.8-max": "qwen4-max",
  "qwen3.6-flash": "qwen3.8-flash",
  "kimi-k2.7-code-highspeed": "kimi-k3.1-pro-highspeed",
  "kimi-k2.6": "kimi-k3",
  "MiniMax-M2.7": "MiniMax-M4",
  "MiniMax-M2.7-highspeed": "MiniMax-M3.1-Flash",
  "MiniMax-M2.5": "MiniMax-M3.1-Flash",
  "gpt-5.5": "gpt-6.2-astra",
  "gpt-5.4": "gpt-6.2-sol",
  "gpt-5.4-mini": "gpt-6-luna",
  "claude-fable-5": "claude-fable-5-2",
  "claude-opus-5": "claude-opus-5-5",
  "claude-sonnet-5": "claude-sonnet-5-5",
};

const providers: ProviderDefinition[] = [
  {
    id: "deepseek",
    displayName: "DeepSeek",
    description: "深度求索官方 API",
    protocol: "openai-completions",
    baseUrl: "https://api.deepseek.com",
    models: [
      model("deepseek-v4-pro", "DeepSeek V4 Pro", "旗舰推理与 Agent", 1_000_000, 384_000, { off: "none", minimal: null, low: "low", medium: null, high: "high", xhigh: null, max: "max" }, "high"),
      model("deepseek-flash", "DeepSeek Flash", "更快、更经济", 1_000_000, 384_000, { off: "none", minimal: null, low: "low", medium: null, high: "high", xhigh: null, max: "max" }, "high"),
    ],
  },
  {
    id: "zhipu",
    displayName: "智谱 GLM",
    description: "智谱 Coding Plan 专用端点，需订阅套餐",
    protocol: "openai-completions",
    baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4",
    formerBaseUrls: ["https://open.bigmodel.cn/api/paas/v4"],
    models: [
      model("glm-5.4", "GLM-5.4", "旗舰长程 Agent，支持图像理解", 1_000_000, 128_000, { off: null, minimal: null, low: "low", medium: null, high: "high", xhigh: null, max: "max" }, "high", { compat: { thinkingFormat: "zai", supportsReasoningEffort: true, zaiToolStream: true } }),
      model("glm-5.3", "GLM-5.3", "上一代旗舰，复杂工程与长任务", 1_000_000, 128_000, { off: null, minimal: null, low: "low", medium: null, high: "high", xhigh: null, max: "max" }, "high", { compat: { thinkingFormat: "zai", supportsReasoningEffort: true, zaiToolStream: true } }),
      model("glm-5.3-flash", "GLM-5.3 Flash", "快速、低成本，原生多模态", 1_000_000, 128_000, { off: null, minimal: null, low: "low", medium: null, high: "high", xhigh: null, max: "max" }, "high", { compat: { thinkingFormat: "zai", supportsReasoningEffort: true, zaiToolStream: true } }),
    ],
  },
  {
    id: "qwen",
    displayName: "阿里云千问",
    description: "阿里云百炼官方 API · 中国站",
    protocol: "openai-completions",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    models: [
      model("qwen4-max", "Qwen 4 Max", "旗舰多模态推理", 1_000_000, 131_072, { off: "none", minimal: null, low: "low", medium: null, high: "high", xhigh: "xhigh", max: null }, "high", { compat: { thinkingFormat: "qwen" } }),
      model("qwen3.7-plus", "Qwen 3.7 Plus", "均衡能力与成本", 1_000_000, 131_072, { off: "none", minimal: null, low: null, medium: null, high: "high", xhigh: null, max: null }, "high", { compat: { thinkingFormat: "qwen", supportsReasoningEffort: false } }),
      model("qwen3.8-flash", "Qwen 3.8 Flash", "高速度、低延迟", 1_000_000, 131_072, { off: "none", minimal: null, low: "low", medium: "medium", high: null, xhigh: "xhigh", max: null }, "low", { compat: { thinkingFormat: "qwen" } }),
    ],
  },
  {
    id: "kimi",
    displayName: "Kimi",
    description: "Moonshot AI 官方 API",
    protocol: "openai-completions",
    baseUrl: "https://api.moonshot.cn/v1",
    models: [
      model("kimi-k3.1-pro", "Kimi K3.1 Pro", "旗舰长程编程与知识工作", 1_048_576, 131_072, { off: null, minimal: null, low: "low", medium: null, high: "high", xhigh: null, max: "max" }, "max", { compat: { supportsReasoningEffort: true } }),
      model("kimi-k3.1-pro-highspeed", "Kimi K3.1 Pro Highspeed", "同等智能，输出更快", 1_048_576, 131_072, { off: null, minimal: null, low: "low", medium: null, high: "high", xhigh: null, max: "max" }, "high", { compat: { supportsReasoningEffort: true } }),
      model("kimi-k3", "Kimi K3", "上一代旗舰，通用多模态与 Agent", 1_048_576, 131_072, { off: null, minimal: null, low: "low", medium: null, high: "high", xhigh: null, max: "max" }, "max", { compat: { supportsReasoningEffort: true } }),
    ],
  },
  {
    id: "minimax",
    displayName: "MiniMax",
    description: "MiniMax 开放平台官方 API",
    protocol: "openai-completions",
    baseUrl: "https://api.minimaxi.com/v1",
    models: [
      model("MiniMax-M4", "MiniMax M4", "3T 旗舰，长程编码与 Agent", 1_000_000, 131_072, { off: null, minimal: null, low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" }, "high"),
      model("MiniMax-M3.1-Flash", "MiniMax M3.1 Flash", "原生多模态，更快更省", 1_000_000, 131_072, { off: null, minimal: null, low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" }, "high"),
    ],
  },
  {
    id: "openai",
    displayName: "OpenAI",
    description: "OpenAI 官方 API",
    protocol: "openai-responses",
    baseUrl: "https://api.openai.com/v1",
    models: [
      model("gpt-6.2-astra", "GPT-6.2 Astra", "最强旗舰，复杂推理与编程", 1_050_000, 128_000, { off: null, minimal: null, low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" }, "high"),
      model("gpt-6.2-sol", "GPT-6.2 Sol", "日常主力，智能与成本均衡", 1_050_000, 128_000, { off: null, minimal: null, low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" }, "medium"),
      model("gpt-6-luna", "GPT-6 Luna", "最快最省，高并发任务", 1_050_000, 128_000, { off: "none", minimal: null, low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" }, "medium"),
    ],
  },
  {
    id: "anthropic",
    displayName: "Anthropic",
    description: "Claude 官方 API",
    protocol: "anthropic-messages",
    baseUrl: "https://api.anthropic.com",
    models: [
      model("claude-fable-5-2", "Claude Fable 5.2", "最高能力长程 Agent", 1_000_000, 128_000, { off: null, minimal: null, low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" }, "high", { compat: { forceAdaptiveThinking: true } }),
      model("claude-opus-5-5", "Claude Opus 5.5", "复杂编程与企业任务", 1_000_000, 128_000, { off: null, minimal: null, low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" }, "high", { compat: { forceAdaptiveThinking: true } }),
      model("claude-sonnet-5-5", "Claude Sonnet 5.5", "速度与能力均衡", 1_000_000, 128_000, { off: null, minimal: null, low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" }, "medium", { compat: { forceAdaptiveThinking: true } }),
    ],
  },
];

export function listThirdPartyProviderPresets(): AgentProviderPreset[] {
  return providers.map((provider) => ({
    id: provider.id,
    displayName: provider.displayName,
    description: provider.description,
    models: provider.models.map((entry) => ({
      id: entry.id,
      displayName: entry.displayName,
      description: entry.description,
      supportedReasoningEfforts: [...entry.supportedReasoningEfforts],
      defaultReasoningEffort: entry.defaultReasoningEffort,
    })),
  }));
}

export function defaultThirdPartySelection(): { providerId: string; model: string; effort: AgentReasoningEffort } {
  const provider = providers[0]!;
  const selectedModel = provider.models[0]!;
  return { providerId: provider.id, model: selectedModel.id, effort: selectedModel.defaultReasoningEffort };
}

export function findThirdPartySelection(providerId: string, modelId: string) {
  const provider = providers.find((entry) => entry.id === providerId);
  const selectedModel = provider?.models.find((entry) => entry.id === modelId);
  return provider && selectedModel ? { provider, model: selectedModel } : undefined;
}

export function hasThirdPartyProvider(providerId: string): boolean {
  return providers.some((provider) => provider.id === providerId);
}

function findModelInProvider(provider: ProviderDefinition, modelId: string): ProviderDefinition["models"][number] {
  return provider.models.find((entry) => entry.id === modelId)
    || provider.models.find((entry) => entry.id === retiredModelSuccessors[modelId])
    || provider.models[0]!;
}

export function resolveStoredThirdPartySelection(providerId: string, modelId: string, effort: AgentReasoningEffort): { providerId: string; model: string; effort: AgentReasoningEffort } {
  const provider = providers.find((entry) => entry.id === providerId) || providers[0]!;
  const selectedModel = findModelInProvider(provider, modelId);
  return {
    providerId: provider.id,
    model: selectedModel.id,
    effort: selectedModel.supportedReasoningEfforts.includes(effort) ? effort : selectedModel.defaultReasoningEffort,
  };
}

function findProviderForEndpoint(protocol: AgentProviderProtocol, baseUrl: string, modelId: string) {
  const normalizedUrl = baseUrl.replace(/\/$/, "");
  const ownsEndpoint = (provider: ProviderDefinition) => [provider.baseUrl, ...(provider.formerBaseUrls ?? [])].includes(normalizedUrl);
  return providers.find((provider) => provider.protocol === protocol && ownsEndpoint(provider) && provider.models.some((entry) => entry.id === modelId))
    || providers.find((entry) => entry.protocol === protocol && ownsEndpoint(entry));
}

export function inferThirdPartySelection(protocol: AgentProviderProtocol, baseUrl: string, modelId: string) {
  const provider = findProviderForEndpoint(protocol, baseUrl, modelId);
  if (!provider) return defaultThirdPartySelection();
  const selectedModel = findModelInProvider(provider, modelId);
  return { providerId: provider.id, model: selectedModel.id, effort: selectedModel.defaultReasoningEffort };
}

export function legacyThirdPartySelection(protocol: AgentProviderProtocol, baseUrl: string, modelId: string): { providerId: string; model: string; effort: AgentReasoningEffort } {
  const original = modelId.trim();
  const provider = findProviderForEndpoint(protocol, baseUrl, original);
  if (!provider) return defaultThirdPartySelection();
  const selectedModel = findModelInProvider(provider, original);
  return {
    providerId: provider.id,
    model: original && original.length <= 240 ? original : selectedModel.id,
    effort: selectedModel.defaultReasoningEffort,
  };
}

export function piProviderFromPreset(providerId: string, modelId: string, apiKey: string): PiProviderConfig | undefined {
  const selection = findThirdPartySelection(providerId, modelId);
  if (!selection) return undefined;
  const { provider, model: selectedModel } = selection;
  return {
    id: runtimeProviderId,
    name: provider.displayName,
    protocol: provider.protocol,
    baseUrl: provider.baseUrl,
    apiKey,
    models: [{ ...selectedModel, inputModalities: ["qwen", "openai"].includes(providerId) ? ["text", "image"] : selectedModel.inputModalities || ["text"] }],
  };
}

function model(
  id: string,
  displayName: string,
  description: string,
  contextWindow: number,
  maxOutputTokens: number,
  thinkingLevelMap: NonNullable<PiModelConfig["thinkingLevelMap"]>,
  defaultReasoningEffort: AgentReasoningEffort,
  pi: Pick<PiModelConfig, "compat"> = {},
): ProviderDefinition["models"][number] {
  const supportedReasoningEfforts = getSupportedThinkingLevels({ reasoning: true, thinkingLevelMap } as Model<Api>) as AgentReasoningEffort[];
  return {
    id,
    displayName,
    description,
    reasoning: supportedReasoningEfforts.some((entry) => entry !== "off"),
    contextWindow,
    maxOutputTokens,
    supportedReasoningEfforts,
    defaultReasoningEffort,
    thinkingLevelMap,
    ...pi,
  };
}
