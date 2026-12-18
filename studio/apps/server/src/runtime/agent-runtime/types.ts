import type {
  AgentApprovalDecision,
  AgentGlobalSettings,
  AgentModelOption,
  AgentProviderPreset,
  AgentRuntimePreference,
  UpdateAgentGlobalSettings,
  AgentReasoningEffort,
  AgentRuntimeDescriptor,
  AgentRuntimeEvent,
  AgentRuntimeId,
  VaultConfig,
  WikiRun,
} from "@the-way-here/shared";
import type { WikiIndex } from "@the-way-here/wiki-core";

export interface AgentExecutionRef {
  runtimeId: AgentRuntimeId;
  sessionId: string;
  turnId: string;
}

export interface StartAgentExecution {
  strictReadOnly?: boolean;
  knowledgeEvidence?: {file:string; reader:string; knowledgeBaseId:string; inputHash:string};
  knowledgeIndex?: WikiIndex;
  images?: Array<{ path: string; mimeType: "image/jpeg" }>;
  cwd: string;
  prompt: string;
  model: string;
  effort: AgentReasoningEffort;
  mode: Exclude<WikiRun["mode"], "validate">;
  config: VaultConfig;
  sessionId?: string;
}

export interface AgentRuntimeEnvelope {
  ref: AgentExecutionRef;
  event: AgentRuntimeEvent;
}

export interface AgentRecoveryState {
  status: "running" | "completed" | "failed" | "interrupted" | "missing";
  finalAnswer?: string;
  error?: string;
}

/** 能不能用。只看本机：命令在不在、密钥配没配，不联网。 */
export type AgentRuntimeAvailability = { available: boolean; reason?: string };

export interface AgentRuntime {
  readonly id: AgentRuntimeId;
  /** 能不能用，不等模型列表。打开应用、读知识库信息这类第一屏就要的东西只等它。 */
  probe(): Promise<AgentRuntimeAvailability>;
  /** 能不能用，以及有哪些模型。Codex 的模型列表要问它的 app-server，连不上服务时要等它那边超时。 */
  inspect(): Promise<AgentRuntimeDescriptor>;
  start(input: StartAgentExecution): Promise<AgentExecutionRef>;
  steer(ref: AgentExecutionRef, prompt: string): Promise<void>;
  interrupt(ref: AgentExecutionRef): Promise<void>;
  decide(ref: AgentExecutionRef, approvalId: string | number, decision: AgentApprovalDecision): Promise<void>;
  recover(ref: AgentExecutionRef): Promise<AgentRecoveryState>;
  deleteSession?(sessionId: string): Promise<void>;
  subscribe(listener: (envelope: AgentRuntimeEnvelope) => void): () => void;
  close(): void;
}

export abstract class RuntimeEventSource {
  private readonly listeners = new Set<(envelope: AgentRuntimeEnvelope) => void>();

  subscribe(listener: (envelope: AgentRuntimeEnvelope) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  protected emit(envelope: AgentRuntimeEnvelope): void {
    for (const listener of this.listeners) listener(envelope);
  }
}

export interface ResolvedAgentSelection {
  runtime: AgentRuntime;
  runtimeId: AgentRuntimeId;
  model: AgentModelOption;
  effort: AgentReasoningEffort;
}

export interface AgentRuntimeProvider {
  resolve(preference: AgentRuntimePreference | undefined, requestedModel: string | undefined, requestedEffort: AgentReasoningEffort | undefined): Promise<ResolvedAgentSelection>;
  require(id: AgentRuntimeId): AgentRuntime;
  subscribe(listener: (envelope: AgentRuntimeEnvelope) => void): () => void;
  close(): void;
}

export interface AgentRuntimeSettings {
  /** 每种运行方式能不能用。不等模型列表。 */
  catalog(refresh?: boolean): Promise<AgentRuntimeDescriptor[]>;
  /** 某一种运行方式的模型列表。Codex 的要它联网去取，只在用户选了它的时候要。 */
  models(id: AgentRuntimeId): Promise<AgentRuntimeDescriptor>;
  providerPresets(): AgentProviderPreset[];
  settings(): AgentGlobalSettings;
  updateSettings(input: UpdateAgentGlobalSettings): Promise<AgentGlobalSettings>;
}
