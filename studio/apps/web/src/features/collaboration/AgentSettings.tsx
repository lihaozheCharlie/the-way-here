import { useUpdateGuard } from "../../shared/update-readiness";
import { SelectInput, TextInput } from "../../shared/form-controls";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type {
  AgentGlobalSettings,
  AgentModelOption,
  AgentProviderPreset,
  AgentReasoningEffort,
  AgentRuntimeDescriptor,
  AgentRuntimeId,
  UpdateAgentGlobalSettings,
} from "@the-way-here/shared";
import { api } from "../../api";
import { useApi } from "../../shared/use-api";
import { Icon } from "../../shared/ui";
import { useDismissLayer } from "../../shared/use-dismiss-layer";
import { useRememberedWindow } from "../../shared/use-remembered-preview";
import "./agent-settings.css";
import { currentLocale, translate, useI18n } from "../../shared/i18n";

function tr(message: string, params?: Record<string, string | number | null | undefined>): string {
  return translate(currentLocale(), message, params);
}

const reasoningSource: Record<AgentReasoningEffort, string> = {
  off: "关闭", minimal: "最少", low: "快速", medium: "标准", high: "深入", xhigh: "更深入", max: "最大", ultra: "极致",
};
export function reasoningLabel(effort: AgentReasoningEffort): string {
  if (effort === "off") return currentLocale() === "en" ? translate("en", "思考深度关闭") : "关闭";
  return tr(reasoningSource[effort]);
}

const defaultAgentModel = "gpt-5.6-sol";
const fallbackProvider: AgentProviderPreset = {
  id: "deepseek",
  displayName: "DeepSeek",
  description: "深度求索官方 API",
  models: [{
    id: "deepseek-v4-pro",
    displayName: "DeepSeek V4 Pro",
    description: "旗舰推理与 Agent",
    supportedReasoningEfforts: ["off", "low", "high", "max"],
    defaultReasoningEffort: "high",
  }],
};
const defaultSettings: AgentGlobalSettings = {
  runtimeId: "codex",
  codex: { model: defaultAgentModel, effort: "high" },
  thirdParty: {
    providerId: fallbackProvider.id,
    model: fallbackProvider.models[0]!.id,
    effort: fallbackProvider.models[0]!.defaultReasoningEffort,
    apiKeyConfigured: false,
    apiKeyConfiguredProviders: [],
    ready: false,
  },
};

const fallbackRuntime: AgentRuntimeDescriptor = {
  id: "codex",
  displayName: "Codex",
  available: true,
  models: [{ runtimeId: "codex", id: defaultAgentModel, displayName: "GPT-5.6-Sol", supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max", "ultra"] }],
};

export type AgentSelection = {
  runtimeId: AgentRuntimeId;
  model: string;
  effort: AgentReasoningEffort;
};

export type AgentSettingsController = ReturnType<typeof useAgentSelection>;

export function useAgentSelection(revision: number) {
  const { data: savedSettings, loading: settingsLoading, error: loadError } = useApi<AgentGlobalSettings>("/api/agent-settings", revision);
  const { data: listed } = useApi<AgentRuntimeDescriptor[]>("/api/agent-runtimes", revision);
  const { data: loadedProviders, loading: providersLoading } = useApi<AgentProviderPreset[]>("/api/agent-provider-presets", revision);
  const providers = loadedProviders?.length ? loadedProviders : [fallbackProvider];
  const [draft, setDraft] = useState<AgentGlobalSettings>(defaultSettings);
  const [baseline, setBaseline] = useState("");
  // 目录不等任何模型列表，打开应用时不为谁等。选了 Codex 才去取它的模型：那要 Codex 联网，连不上 OpenAI 的网络下要等它超时。
  // baseline 有了才问：那时设置已经读回来、草稿就是存的那一份，不会因为初始草稿的默认值先去问一下。
  const wantsCodexModels = Boolean(baseline) && draft.runtimeId === "codex";
  const { data: withCodexModels, loading: codexModelsLoading } = useApi<AgentRuntimeDescriptor[]>(wantsCodexModels ? "/api/agent-runtimes?models=codex" : "", revision);
  const catalog = withCodexModels ?? listed;
  const runtimes = catalog?.length ? catalog : [fallbackRuntime];
  const [apiKey, setApiKey] = useState("");
  const [clearApiKey, setClearApiKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const draftRef = useRef(draft);
  const baselineRef = useRef(baseline);
  const apiKeyRef = useRef(apiKey);
  const clearApiKeyRef = useRef(clearApiKey);
  const pendingConsent = useRef<boolean | undefined>(undefined);
  const savingRef = useRef<Promise<void> | null>(null);

  useEffect(() => {
    if (!savedSettings) return;
    const signature = JSON.stringify(savedSettings);
    if (signature === baselineRef.current || savingRef.current) return;
    if (baselineRef.current && (JSON.stringify(draftRef.current) !== baselineRef.current || apiKeyRef.current || clearApiKeyRef.current)) return;
    draftRef.current = savedSettings;
    baselineRef.current = signature;
    setDraft(savedSettings);
    setBaseline(signature);
    setApiKey("");
    setClearApiKey(false);
    setError("");
  }, [savedSettings]);

  const codexRuntime = runtimes.find((entry) => entry.id === "codex") || fallbackRuntime;
  const codexModels = codexRuntime.models.length ? codexRuntime.models : fallbackRuntime.models;
  const selectedCodexModel = codexModels.find((entry) => entry.id === draft.codex.model) || codexModels[0]!;
  const codexEfforts = effortsOf(selectedCodexModel);
  const selectedProvider = providers.find((entry) => entry.id === draft.thirdParty.providerId) || providers[0]!;
  const selectedThirdPartyModel = selectedProvider.models.find((entry) => entry.id === draft.thirdParty.model) || selectedProvider.models[0]!;
  const thirdPartyEfforts = selectedThirdPartyModel.supportedReasoningEfforts;
  const savedKeyForProvider = draft.thirdParty.apiKeyConfiguredProviders.includes(selectedProvider.id);
  const configuredApiKey = !clearApiKey && (savedKeyForProvider || Boolean(apiKey));
  const dirty = Boolean(baseline) && (JSON.stringify(draft) !== baseline || Boolean(apiKey) || clearApiKey);
  useUpdateGuard(() => !dirty && !saving);

  function update(next: (current: AgentGlobalSettings) => AgentGlobalSettings) {
    const value = next(draftRef.current);
    draftRef.current = value;
    setDraft(value);
    setSaved(false);
    setError("");
  }

  function selectRuntime(runtimeId: AgentRuntimeId) {
    pendingConsent.current = undefined;
    update((current) => ({ ...current, runtimeId, dataConsent: current.runtimeId === runtimeId ? current.dataConsent : undefined }));
  }

  function selectCodexModel(model: string) {
    const option = codexModels.find((entry) => entry.id === model) || selectedCodexModel;
    const supported = effortsOf(option);
    update((current) => ({
      ...current,
      codex: { model: option.id, effort: supported.includes(current.codex.effort) ? current.codex.effort : option.defaultReasoningEffort || supported[0]! },
    }));
  }

  function selectProvider(providerId: string) {
    pendingConsent.current = undefined;
    const provider = providers.find((entry) => entry.id === providerId) || providers[0]!;
    const model = provider.models[0]!;
    apiKeyRef.current = "";
    clearApiKeyRef.current = false;
    setApiKey("");
    setClearApiKey(false);
    update((current) => ({
      ...current,
      dataConsent: current.thirdParty.providerId === provider.id ? current.dataConsent : undefined,
      thirdParty: { ...current.thirdParty, providerId: provider.id, model: model.id, effort: model.defaultReasoningEffort },
    }));
  }

  function selectThirdPartyModel(modelId: string) {
    const model = selectedProvider.models.find((entry) => entry.id === modelId) || selectedThirdPartyModel;
    update((current) => ({
      ...current,
      thirdParty: {
        ...current.thirdParty,
        model: model.id,
        effort: model.supportedReasoningEfforts.includes(current.thirdParty.effort)
          ? current.thirdParty.effort
          : model.defaultReasoningEffort,
      },
    }));
  }

  function selection(settings = draft): AgentSelection {
    if (settings.runtimeId === "codex") {
      const option = codexModels.find((entry) => entry.id === settings.codex.model);
      // Codex 的真列表还没回来：照设置里存的发，服务端开始任务时会对着真列表核对；不拿备用列表里的模型顶替。
      // 真列表回来了、存的那个却已经不在里面（下线了）：和以前一样用列表里的第一个。
      const realListArrived = Boolean(withCodexModels?.some((runtime) => runtime.models.length));
      if (!option && settings.codex.model && !realListArrived) return { runtimeId: "codex", model: settings.codex.model, effort: settings.codex.effort };
      const chosen = option ?? codexModels[0]!;
      const supported = effortsOf(chosen);
      return { runtimeId: "codex", model: chosen.id, effort: supported.includes(settings.codex.effort) ? settings.codex.effort : supported[0]! };
    }
    return { runtimeId: "pi", model: `global-third-party/${settings.thirdParty.model}`, effort: settings.thirdParty.effort };
  }

  async function save(includeKey = true, consent?: boolean): Promise<AgentSelection> {
    if (!baselineRef.current) throw new Error(loadError || tr("正在读取全局 AI 设置"));
    if (consent !== undefined) pendingConsent.current = consent;
    else consent = pendingConsent.current;
    while (true) {
      if (savingRef.current) {
        await savingRef.current;
        continue;
      }
      const current = draftRef.current;
      const currentKey = includeKey ? apiKeyRef.current : "";
      const currentClear = clearApiKeyRef.current;
      const signature = JSON.stringify(current);
      if (signature === baselineRef.current && !currentKey && !currentClear && consent === undefined) return selection(current);
      const provider = providers.find((entry) => entry.id === current.thirdParty.providerId) || providers[0]!;
      const model = provider.models.find((entry) => entry.id === current.thirdParty.model) || provider.models[0]!;
      const payload: UpdateAgentGlobalSettings = {
        dataSharingConsent: consent,
        runtimeId: current.runtimeId,
        codex: { ...current.codex, model: current.codex.model || codexModels[0]!.id },
        thirdParty: {
          providerId: provider.id,
          model: model.id,
          effort: model.supportedReasoningEfforts.includes(current.thirdParty.effort) ? current.thirdParty.effort : model.defaultReasoningEffort,
          apiKey: currentKey || undefined,
          clearApiKey: currentClear,
        },
      };
      setSaving(true);
      setError("");
      const request = (async () => {
        try {
          const result = await api<AgentGlobalSettings>("/api/agent-settings", { method: "PUT", body: JSON.stringify(payload) });
          baselineRef.current = JSON.stringify(result);
          setBaseline(baselineRef.current);
          if (JSON.stringify(draftRef.current) === signature) {
            draftRef.current = result;
            setDraft(result);
          }
          if (currentKey && apiKeyRef.current === currentKey) { apiKeyRef.current = ""; setApiKey(""); }
          if (clearApiKeyRef.current === currentClear) { clearApiKeyRef.current = false; setClearApiKey(false); }
          setSaved(true);
          consent = undefined;
          pendingConsent.current = undefined;
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : String(reason));
          throw reason;
        }
      })();
      savingRef.current = request;
      try { await request; } finally { savingRef.current = null; setSaving(false); }
    }
  }

  useEffect(() => {
    if (!baseline || saving || error || (JSON.stringify(draft) === baseline && !clearApiKey)) return;
    const timer = window.setTimeout(() => { void save(false).catch(() => undefined); }, 250);
    return () => window.clearTimeout(timer);
  }, [draft, baseline, saving, error, apiKey, clearApiKey]);

  const activeSelection = selection();
  return {
    draft,
    providers,
    selectedProvider,
    selectedThirdPartyModel,
    thirdPartyEfforts,
    loading: settingsLoading || providersLoading,
    saving,
    dirty,
    saved,
    error,
    loadError,
    apiKey,
    configuredApiKey,
    codexRuntime,
    codexModels,
    codexModelsLoading,
    codexEfforts,
    runtimeId: activeSelection.runtimeId,
    model: activeSelection.model,
    effort: activeSelection.effort,
    providerDisplayName: selectedProvider.displayName,
    selectRuntime,
    selectCodexModel,
    selectProvider,
    selectThirdPartyModel,
    setCodexEffort: (effort: AgentReasoningEffort) => update((current) => ({ ...current, codex: { ...current.codex, effort } })),
    setThirdPartyEffort: (effort: AgentReasoningEffort) => update((current) => ({ ...current, thirdParty: { ...current.thirdParty, effort } })),
    setApiKey: (value: string) => { apiKeyRef.current = value; clearApiKeyRef.current = false; setApiKey(value); setClearApiKey(false); setSaved(false); setError(""); },
    removeApiKey: () => { apiKeyRef.current = ""; clearApiKeyRef.current = true; setApiKey(""); setClearApiKey(true); setSaved(false); setError(""); },
    save,
    changeDataConsent: (allowed: boolean) => save(false, allowed),
  };
}

export function AgentComposerSettings({ id, agent, runtimeId, label }: { id: string; agent: AgentSettingsController; runtimeId?: AgentRuntimeId; label?: string }) {
  useI18n();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const windowState = useRememberedWindow(`agent-settings:${id}`);
  useDismissLayer(windowState.open, windowState.hide, { priority: 2, element: dialogRef, outside: true });
  useEffect(() => { if (windowState.open) { if (!dialogRef.current?.open) dialogRef.current?.show(); } else dialogRef.current?.close(); }, [windowState.open]);
  return <>
    <button type="button" className={`agent-settings-trigger${label ? " is-model-chip" : ""}`} aria-label={tr("AI 设置")} title={tr("切换模型与思考深度")} onClick={windowState.show}>{label ? <><span>{label}</span><Icon name="down" size={13} /></> : <Icon name="controls" size={16} />}</button>
    <dialog ref={dialogRef} className="agent-settings-dialog" aria-labelledby={`${id}-heading`} onCancel={event => { event.preventDefault(); windowState.hide(); }} onKeyDown={(event) => { if (event.key === "Tab") event.stopPropagation(); }}>
      <header className="agent-settings-header"><button type="button" aria-label={tr("返回对话")} onClick={windowState.hide}><Icon name="back" size={18} /></button><h2 id={`${id}-heading`}>{tr("AI 设置")}</h2></header>
      <AiConfiguration id={id} agent={agent} runtimeId={runtimeId} />
    </dialog>
  </>;
}

export function AiConfiguration({ id, agent, runtimeId, heading }: { id: string; agent: AgentSettingsController; runtimeId?: AgentRuntimeId; heading?: ReactNode }) {
  useI18n();
  const { draft } = agent;
  const codexSelected = draft.runtimeId === "codex";
  const recipientId = draft.runtimeId === "pi" ? `pi:${agent.selectedProvider.id}` : "codex";
  const recipient = codexSelected ? tr("你选择的 Codex CLI 及其配置的模型服务（默认 OpenAI）") : agent.selectedProvider.displayName;
  const [editingKey, setEditingKey] = useState(false);
  useEffect(() => { setEditingKey(false); }, [draft.thirdParty.providerId]);

  return <fieldset className="ai-configuration">
    <legend className="sr-only">{tr("全局 AI 设置")}</legend>
    <div className="agent-settings-body">
    {heading}
    {runtimeId && <p className="agent-settings-notice"><Icon name="info" size={14} /><span>{tr("模型和思考深度调整从下一轮生效，当前回复不受影响。继续本对话需使用 ${runtime}；切换运行方式请开始新对话。", { runtime: runtimeId === "pi" ? tr("第三方模型") : "Codex" })}</span></p>}
    <h3 className="agent-config-section-title">{tr("运行方式")}</h3>
    <div className="ai-runtime-choices" role="radiogroup" aria-label={tr("选择 Agent 运行方式")}>
      <button type="button" role="radio" disabled={Boolean(runtimeId && runtimeId !== "codex")} aria-checked={codexSelected} className={codexSelected ? "active" : ""} onClick={() => agent.selectRuntime("codex")}>
        <span className="ai-runtime-mark"><Icon name="spark" size={16} /></span><span><b>Codex</b><small>{tr("使用本机 Codex 登录与模型能力")}</small></span><i data-state={agent.codexRuntime.available ? "good" : "watch"}>{agent.loading ? tr("读取中") : agent.codexRuntime.available ? tr("已就绪") : tr("不可用")}</i>
      </button>
      <button type="button" role="radio" disabled={Boolean(runtimeId && runtimeId !== "pi")} aria-checked={draft.runtimeId === "pi"} className={draft.runtimeId === "pi" ? "active" : ""} onClick={() => agent.selectRuntime("pi")}>
        <span className="ai-runtime-mark"><Icon name="controls" size={16} /></span><span><b>{tr("第三方模型")}</b><small>{tr("使用你选择的模型服务和密钥")}</small></span><i data-state={agent.configuredApiKey ? "good" : "watch"}>{agent.loading ? tr("读取中") : agent.apiKey ? tr("待应用") : agent.configuredApiKey ? tr("已配置") : tr("待配置")}</i>
      </button>
    </div>

    {codexSelected ? <div className="ai-config-fields ai-config-fields--codex">
      <label htmlFor={`${id}-codex-model`}><span>{tr("模型")}</span><SelectInput id={`${id}-codex-model`} disabled={agent.codexModelsLoading} value={agent.codexModels.some((entry) => entry.id === draft.codex.model) ? draft.codex.model : agent.codexModels[0]?.id} onChange={(event) => agent.selectCodexModel(event.target.value)}>{agent.codexModels.map((entry) => <option key={entry.id} value={entry.id}>{entry.displayName}</option>)}</SelectInput></label>
      <label htmlFor={`${id}-codex-effort`}><span>{tr("思考深度")}</span><SelectInput id={`${id}-codex-effort`} value={agent.codexEfforts.includes(draft.codex.effort) ? draft.codex.effort : agent.codexEfforts[0]} onChange={(event) => agent.setCodexEffort(event.target.value as AgentReasoningEffort)}>{agent.codexEfforts.map((entry) => <option key={entry} value={entry}>{reasoningLabel(entry)}</option>)}</SelectInput></label>
      {agent.codexModelsLoading && <p className="ai-config-warning" role="status">{tr("正在读取 Codex 的模型列表…")}</p>}
      {!agent.codexRuntime.available && <p className="ai-config-warning">{tr(agent.codexRuntime.reason || "本机没有可用的 Codex。")}</p>}
    </div> : <div className="ai-config-fields ai-config-fields--third-party">
      <label className="wide" htmlFor={`${id}-provider`}><span>{tr("模型厂商")}</span><SelectInput id={`${id}-provider`} value={agent.selectedProvider.id} onChange={(event) => agent.selectProvider(event.target.value)}>{agent.providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.displayName} · {tr(provider.description)}</option>)}</SelectInput></label>
      <section className="wide ai-model-bundle" aria-labelledby={`${id}-model-bundle-label`}>
        <header><span id={`${id}-model-bundle-label`}>{tr("模型与思考")}</span><span className="agent-config-help" tabIndex={0} aria-label={tr("模型不同，可选的思考深度也不同")} title={tr("模型不同，可选的思考深度也不同")}><Icon name="info" size={13} /></span></header>
        <div>
          <label htmlFor={`${id}-model`}><span>{tr("模型")}</span><SelectInput id={`${id}-model`} value={agent.selectedThirdPartyModel.id} onChange={(event) => agent.selectThirdPartyModel(event.target.value)}>{agent.selectedProvider.models.map((model) => <option key={model.id} value={model.id}>{model.displayName}{model.description ? ` · ${tr(model.description)}` : ""}</option>)}</SelectInput></label>
          <label htmlFor={`${id}-third-party-effort`}><span>{tr("思考深度")}</span><SelectInput id={`${id}-third-party-effort`} value={agent.thirdPartyEfforts.includes(draft.thirdParty.effort) ? draft.thirdParty.effort : agent.selectedThirdPartyModel.defaultReasoningEffort} onChange={(event) => agent.setThirdPartyEffort(event.target.value as AgentReasoningEffort)}>{agent.thirdPartyEfforts.map((entry) => <option key={entry} value={entry}>{reasoningLabel(entry)}</option>)}</SelectInput></label>
        </div>
      </section>
      <div className="wide ai-key-field">
        <div className="agent-key-label"><span className="agent-key-name">{agent.selectedProvider.displayName} API Key</span><span data-state={agent.configuredApiKey ? "good" : "watch"}>{agent.apiKey ? tr("待保存") : agent.configuredApiKey ? tr("已保存") : tr("未配置")}</span><button type="button" onClick={() => setEditingKey(true)}>{agent.configuredApiKey ? tr("更换") : tr("添加")}</button>{agent.configuredApiKey && <button type="button" onClick={() => { agent.removeApiKey(); setEditingKey(false); }}>{tr("移除")}</button>}</div>
        {editingKey && <div className="agent-key-editor"><label htmlFor={`${id}-api-key`} className="sr-only">{agent.selectedProvider.displayName} API Key</label><TextInput id={`${id}-api-key`} name={`${id}-api-key`} type="password" autoComplete="new-password" value={agent.apiKey} onChange={(event) => agent.setApiKey(event.target.value)} placeholder={tr("粘贴 ${agent.selectedProvider.displayName} API Key", { "agent.selectedProvider.displayName": agent.selectedProvider.displayName })} /><button type="button" disabled={!agent.apiKey || agent.saving} onClick={() => { void agent.save().then(() => setEditingKey(false)).catch(() => undefined); }}>{agent.saving ? tr("保存中…") : tr("保存密钥")}</button><button type="button" onClick={() => { agent.setApiKey(""); setEditingKey(false); }}>{tr("取消")}</button></div>}
        {editingKey && <p className="preferences-key-note">{tr("密钥只保存在本机")}</p>}
      </div>
    </div>}

    <p className="ai-config-save-state" role="status">{agent.loading ? tr("正在读取设置…") : agent.saving ? tr("正在保存…") : agent.error ? <><span>{tr("保存失败")}</span><button type="button" onClick={() => void agent.save().catch(() => undefined)}>{tr("重试")}</button></> : agent.apiKey ? tr("密钥输入完成后点击保存密钥") : agent.dirty ? tr("更改将自动保存") : agent.saved ? tr("已保存，所有对话生效") : ""}</p>
    <section className="ai-data-sharing" aria-labelledby={`${id}-data-heading`}>
      <h3 id={`${id}-data-heading`}>{tr("允许 AI 使用哪些资料")}</h3>
      <p>{tr("接收方：${recipient}。对话、整理和自动更新可能发送输入、相关日记、知识页面、照片预览、账单内容及历史对话；AI 可继续读取当前知识库及你授权目录中的任务相关资料。用途是回答、整理和更新知识。", { recipient })}</p>
      <p>{tr("资料会离开设备。服务商的保留、训练使用及处理地区以其政策和账户设置为准。撤回许可会阻止新请求并停止活动任务，已发送的资料需向服务商申请删除。更换服务后需重新同意。")}{draft.runtimeId !== "pi" && tr("修改本机 CLI 的模型服务配置前请先撤回许可。")}</p>
      <label><input type="checkbox" disabled={agent.loading || agent.saving} checked={agent.draft.dataConsent?.version === 1 && agent.draft.dataConsent.recipientId === recipientId} onChange={event => void agent.changeDataConsent(event.target.checked).catch(() => undefined)} /><span>{tr("我已了解并允许向上述服务发送任务所需资料，包括我启用的自动更新")}</span></label>
      <a href="/privacy" target="_blank" rel="noreferrer">{tr("隐私与数据使用说明")}</a>
    </section>
    {(agent.error || agent.loadError) && <p className="ai-config-error" role="alert">{tr(agent.error || agent.loadError || "")}</p>}
    </div>
  </fieldset>;
}

function effortsOf(model: AgentModelOption): AgentReasoningEffort[] {
  return model.supportedReasoningEfforts.length ? model.supportedReasoningEfforts : ["off"];
}
