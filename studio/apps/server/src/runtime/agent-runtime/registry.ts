import type {
  AgentGlobalSettings,
  AgentModelOption,
  AgentProviderPreset,
  AgentReasoningEffort,
  AgentRuntimeDescriptor,
  AgentRuntimeId,
  AgentRuntimePreference,
  UpdateAgentGlobalSettings,
  VaultConfig,
} from "@the-way-here/shared";
import { AgentSettingsStore, AgentSettingsValidationError, type AgentSettingsSnapshot } from "./agent-settings-store.js";
import { CodexRuntimeAdapter } from "./codex-runtime-adapter.js";
import { PiRuntimeAdapter } from "./pi/pi-runtime-adapter.js";
import { listThirdPartyProviderPresets } from "./third-party-provider-catalog.js";
import { hasDataConsent, protectRuntime } from "./data-consent.js";
import type { AgentRuntime, AgentRuntimeEnvelope, AgentRuntimeProvider, AgentRuntimeSettings, ResolvedAgentSelection } from "./types.js";

export class AgentRuntimeRegistry implements AgentRuntimeProvider, AgentRuntimeSettings {
  private readonly runtimes = new Map<AgentRuntimeId, AgentRuntime>();
  private readonly listeners = new Set<(envelope: AgentRuntimeEnvelope) => void>();
  private readonly enabled: Record<AgentRuntimeId, boolean>;
  private readonly pi: PiRuntimeAdapter;
  private updateQueue: Promise<unknown> = Promise.resolve();
  // 问过一次就记下。settled 是已经回来的那一份（不管能不能用）；promise 让同时在问的调用方等同一个结果。
  private readonly descriptions = new Map<AgentRuntimeId, { promise: Promise<AgentRuntimeDescriptor>; settled?: AgentRuntimeDescriptor }>();
  private readonly protectedRuntimes: Array<ReturnType<typeof protectRuntime>> = [];

  private constructor(
    config: VaultConfig["agents"],
    private readonly settingsStore: AgentSettingsStore,
    private globalSettings: AgentSettingsSnapshot,
    vaultRoot: string,
  ) {
    this.enabled = {
      codex: config.runtimes.codex.enabled,
      pi: config.runtimes.pi.enabled,
    };
    this.pi = new PiRuntimeAdapter(vaultRoot, config.runtimes.pi.enabled, globalSettings.provider ? [globalSettings.provider] : []);
    this.register(new CodexRuntimeAdapter(process.env.TWH_CODEX_COMMAND || config.runtimes.codex.command));
    this.register(this.pi);
  }

  static async create(config: VaultConfig["agents"], vaultRoot: string): Promise<AgentRuntimeRegistry> {
    const settingsStore = new AgentSettingsStore(config, vaultRoot);
    const settings = await settingsStore.load();
    return new AgentRuntimeRegistry(config, settingsStore, settings, vaultRoot);
  }

  /**
   * 每种运行方式能不能用。不等任何模型列表：打开应用、画第一屏都要它，而 Codex 的列表要它联网，
   * 连不上 OpenAI 的网络下要等它那边超时。已经取过模型的那一种给完整的那一份。要模型列表用 models()。
   */
  async catalog(refresh = false): Promise<AgentRuntimeDescriptor[]> {
    if (refresh) this.descriptions.clear();
    return Promise.all([...this.runtimes.keys()].map(id => this.availabilityOf(id)));
  }

  /** 某一种运行方式的模型列表。Codex 的要起它的 app-server 去问；只在用户选了它、要看它的模型时调用。 */
  models(id: AgentRuntimeId): Promise<AgentRuntimeDescriptor> {
    return this.describe(id);
  }

  /** 全局设置里选的那一种现在能不能用。界面问「AI 能不能用」时问的是这个，不是「机器上有哪一种能用」。 */
  selected(): Promise<AgentRuntimeDescriptor> {
    return this.availabilityOf(this.globalSettings.public.runtimeId);
  }

  private unavailable(id: AgentRuntimeId, reason: string): AgentRuntimeDescriptor {
    return { id, displayName: runtimeName(id), available: false, reason, models: [] };
  }

  private async availabilityOf(id: AgentRuntimeId): Promise<AgentRuntimeDescriptor> {
    const settled = this.descriptions.get(id)?.settled;
    if (settled) return settled;
    const runtime = this.runtimes.get(id);
    if (!this.enabled[id] || !runtime) return this.unavailable(id, "运行时未启用");
    return { id, displayName: runtimeName(id), ...await runtime.probe(), models: [] };
  }

  private describe(id: AgentRuntimeId): Promise<AgentRuntimeDescriptor> {
    const cached = this.descriptions.get(id);
    if (cached) return cached.promise;
    const runtime = this.runtimes.get(id);
    const described = !this.enabled[id] || !runtime
      ? Promise.resolve(this.unavailable(id, "运行时未启用"))
      : runtime.inspect().catch(error => this.unavailable(id, error instanceof Error ? error.message : "运行时初始化失败"));
    const entry: { promise: Promise<AgentRuntimeDescriptor>; settled?: AgentRuntimeDescriptor } = {
      promise: described.then(descriptor => { entry.settled = descriptor; return descriptor; }),
    };
    this.descriptions.set(id, entry);
    return entry.promise;
  }

  settings(): AgentGlobalSettings {
    return this.globalSettings.public;
  }

  providerPresets(): AgentProviderPreset[] {
    return listThirdPartyProviderPresets();
  }

  updateSettings(input: UpdateAgentGlobalSettings): Promise<AgentGlobalSettings> {
    const update = this.updateQueue.catch(() => undefined).then(() => this.applySettings(input));
    this.updateQueue = update;
    return update;
  }

  private async applySettings(input: UpdateAgentGlobalSettings): Promise<AgentGlobalSettings> {
    // 请求体可能是 null：这一句不能先抛 TypeError，交给存储层的校验拒成 400。
    if (input?.runtimeId === "pi" && !this.enabled.pi) throw new AgentSettingsValidationError("此工作区未启用第三方模型运行方式");
    const previousKey = this.globalSettings.provider?.apiKey;
    const next = await this.settingsStore.update(input);
    this.globalSettings = next;
    await Promise.all(this.protectedRuntimes.filter(runtime => !hasDataConsent(runtime.id, next.public) || runtime.id === "pi" && previousKey !== next.provider?.apiKey).map(runtime => runtime.revoke()));
    this.pi.configure(this.enabled.pi, next.provider ? [next.provider] : []);
    this.descriptions.delete("pi");
    return next.public;
  }

  async resolve(preference: AgentRuntimePreference | undefined, requestedModel: string | undefined, requestedEffort: AgentReasoningEffort | undefined): Promise<ResolvedAgentSelection> {
    // 只看任务指定的那一种，没指定就是全局设置里选的那一种。另一种不去问：没选 Codex 的人不该等 Codex 联网。
    const chosen = preference && preference !== "auto" ? preference : this.globalSettings.public.runtimeId;
    const descriptor = await this.describe(chosen);
    if (!descriptor.available || !descriptor.models.length) {
      throw new Error(`${runtimeName(chosen)}当前不可用，请先完成全局 AI 设置`);
    }
    let model: AgentModelOption | undefined;
    const configured = descriptor.id === "pi" ? this.globalSettings.public.thirdParty : this.globalSettings.public[descriptor.id];
    const configuredModel = configured?.model;
    if (requestedModel) {
      model = descriptor.models.find((entry) => entry.id === requestedModel);
      if (!model) throw new Error(`${descriptor.displayName} 中不存在模型：${requestedModel}`);
    } else {
      model = descriptor.models.find((entry) => entry.id === configuredModel || entry.id.endsWith(`/${configuredModel}`));
    }
    model ||= descriptor.models[0];
    if (!model) throw new Error(`${descriptor.displayName} 没有可用模型`);
    const supported = model.supportedReasoningEfforts.length ? model.supportedReasoningEfforts : ["off" as const];
    const configuredEffort = configured?.effort;
    const preferredEffort = requestedEffort || configuredEffort;
    const effort = preferredEffort && supported.includes(preferredEffort)
      ? preferredEffort
      : model.defaultReasoningEffort && supported.includes(model.defaultReasoningEffort)
        ? model.defaultReasoningEffort
        : supported.includes("high") ? "high" : supported[0]!;
    return { runtime: this.require(descriptor.id), runtimeId: descriptor.id, model, effort };
  }

  require(id: AgentRuntimeId): AgentRuntime {
    const runtime = this.runtimes.get(id);
    if (!runtime) throw new Error(`Agent 运行时不存在：${id}`);
    return runtime;
  }

  subscribe(listener: (envelope: AgentRuntimeEnvelope) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  close(): void {
    for (const runtime of this.runtimes.values()) runtime.close();
    this.listeners.clear();
  }

  private register(runtime: AgentRuntime): void {
    const protectedRuntime = protectRuntime(runtime, () => this.globalSettings.public);
    this.protectedRuntimes.push(protectedRuntime);
    this.runtimes.set(runtime.id, protectedRuntime);
    runtime.subscribe((envelope) => {
      for (const listener of this.listeners) listener(envelope);
    });
  }
}

function runtimeName(id: AgentRuntimeId): string {
  return id === "pi" ? "第三方模型" : "Codex";
}
