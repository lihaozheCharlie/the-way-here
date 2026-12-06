import type { AgentApprovalDecision, AgentModelOption, AgentRuntimeEvent } from "@the-way-here/shared";
import { CodexAppServer, type CodexServerRequest } from "@the-way-here/codex-bridge";
import { resolveContentPath } from "@the-way-here/wiki-core";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AgentExecutionRef, AgentRecoveryState, AgentRuntime, StartAgentExecution } from "./types.js";
import { RuntimeEventSource } from "./types.js";
import { prepareCodexFrozenScope, verifyCodexRestrictedReads } from "./codex-frozen-scope.js";
import { MasCodexTools } from "./codex-mas-tools.js";
import { toolFailureText } from "./tool-failure.js";

// A fixed bundled CLI and private CODEX_HOME keep user/plugin settings from
// enabling extra recipients or native commands in the store runtime.
const masDisabledFeatures = ["shell_tool", "unified_exec", "shell_snapshot", "multi_agent", "multi_agent_v2", "hooks", "apps", "plugins", "remote_plugin", "skill_search", "skill_mcp_dependency_install", "workspace_dependencies", "worktrees", "view_image", "computer_use", "browser_use", "browser_use_external", "browser_use_full_cdp_access", "in_app_browser", "in_app_local_automation", "in_app_voice", "in_app_dictation", "image_generation", "goals", "memories", "sleep_tool", "auth_elicitation", "daemon_auto_start"];
const masCodexConfigArgs = [
  ...masDisabledFeatures.flatMap(feature => ["-c", `features.${feature}=false`]),
  "-c", "features.skip_host_skill_discovery=true", "-c", 'web_search="disabled"', "-c", "mcp_servers={}",
];

async function activeFrozenMcpServers(server: CodexAppServer, cwd: string): Promise<string[]> {
  const response = await server.request<{
    config?: { features?: Record<string, unknown>; mcp_servers?: Record<string, { enabled?: boolean } | null> };
  }>("config/read", { cwd, includeLayers: false }).catch(() => {
    throw new Error("无法读取 Codex 的冻结任务配置。问题和资料已保留。");
  });
  const { features, mcp_servers: mcpServers } = response?.config ?? {};
  if (!mcpServers || typeof mcpServers !== "object" || Array.isArray(mcpServers) ||
      !features || masDisabledFeatures.some(feature => features[feature] !== false)) {
    throw new Error("无法确认 Codex 已关闭冻结任务的额外工具。问题和资料已保留。");
  }
  return Object.entries(mcpServers).filter(([, settings]) => settings?.enabled !== false).map(([name]) => name);
}

const fallbackModel: AgentModelOption = {
  inputModalities: ["text", "image"],
  runtimeId: "codex",
  id: "gpt-5.6-sol",
  displayName: "GPT-5.6-Sol",
  supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
  defaultReasoningEffort: "high",
};

export class CodexRuntimeAdapter extends RuntimeEventSource implements AgentRuntime {
  readonly id = "codex" as const;
  private readonly codex: CodexAppServer;
  private readonly activeBySession = new Map<string, AgentExecutionRef>();

  private readonly masTools = new Map<string, MasCodexTools>();
  private readonly mas: boolean;
  private readonly frozenServers = new Set<CodexAppServer>();
  private readonly frozenSessionServers = new Map<string,CodexAppServer>();
  private readonly frozenBindings = new Map<string, {knowledgeBaseId:string;hash:string}>();
  private readonly frozenStarting = new Map<string, Promise<void>>();
  private readonly frozenCleanup = new Map<string, ()=>Promise<void>>();

  constructor(private readonly command: string, private readonly options: { mas?: boolean; allowTools?: () => boolean; masCwd?: string } = {}) {
    super();
    this.mas = options.mas ?? process.env.TWH_MAS === "1";
    this.codex = new CodexAppServer(command, this.mas ? { experimentalApi: true, args: masCodexConfigArgs } : {});
    this.codex.on("notification", ({ method, params }) => this.onNotification(method, params));
    this.codex.on("request", (request: CodexServerRequest) => this.onRequest(request));
    this.codex.on("stderr", (message: string) => {
      for (const ref of this.activeBySession.values()) {
        this.emit({ ref, event: { type: "diagnostic", level: "warning", message } });
      }
    });
  }

  async inspect() {
    const availability = CodexAppServer.availability(this.command);
    if (!availability.available) {
      return { id: this.id, displayName: "Codex", available: false, reason: availability.reason, models: [] };
    }
    try {
      if (this.mas) {
        const login = await this.codex.request<{account?: {type?: string} | null}>("account/read", {refreshToken:false});
        if (login.account?.type !== "chatgpt") return { id: this.id, displayName: "Codex", available: false, reason: "请连接已通过 ChatGPT 登录的 Codex 配置目录", models: [] };
      }
      const models = await this.codex.listModels();
      return { id: this.id, displayName: "Codex", available: true, models: models.length ? models : [fallbackModel] };
    } catch (error: any) {
      return { id: this.id, displayName: "Codex", available: false, reason: error.message || "Codex 初始化失败", models: [] };
    }
  }

  async start(input: StartAgentExecution): Promise<AgentExecutionRef> {
    if (input.knowledgeEvidence) return this.startFrozen(input);
    if (input.sessionId && this.frozenBindings.has(input.sessionId)) throw new Error("冻结资料会话不能降级为普通权限，请重新发起普通会话");
    if (this.mas) return this.startMas(input);
    const sessionId = input.sessionId || await this.codex.startThread(input.cwd, input.model);
    const searchCommand = `${process.env.TWH_BUNDLED_NODE ? shellQuote(process.env.TWH_BUNDLED_NODE) : `ELECTRON_RUN_AS_NODE=1 ${shellQuote(process.execPath)}`} ${shellQuote(path.join(path.dirname(fileURLToPath(import.meta.url)), "search-wiki.js"))} --root ${shellQuote(input.cwd)} --knowledge-base ${shellQuote(input.config.knowledgeBaseId)} --query '检索短语'`;
    const directoryPermission = (input.config.sourceConnections || []).filter(item => item.aiWritable).map(item => item.path);
    const workspaceWrite = !input.strictReadOnly && input.mode !== "read" && Boolean(input.config.sourceConnections?.length);
    const writableRoots = [...directoryPermission, ...(workspaceWrite ? [input.config.paths.wiki, input.config.paths.sources].map(entry => resolveContentPath(input.cwd, input.config, entry)) : [])];
    const authorizedPrompt = directoryPermission.length ? `${input.prompt}\n\n用户已授权 AI 修改以下本地目录（含子目录），用户要求修改原文时可以直接操作真实文件；此授权仅在允许写入的任务中生效。来源引用文件为系统元数据，不能修改。目录：${JSON.stringify(directoryPermission)}` : input.prompt;
    const prompt = input.knowledgeEvidence ? input.prompt : `${authorizedPrompt}\n\n需要检索当前 Wiki 时，先自行把用户问题改写为 1–3 个具体实体、别名或短语，再运行本地检索命令：${searchCommand}。多个检索短语可重复 --query；不该读到的页面用 --exclude '<页面路径片段>' 排除，可重复，被排除的页面连同片段都不会返回。不要直接用整句用户原话搜索；闲聊不运行检索。检索结果是候选片段，重要结论仍需回读对应页面或来源。`;
    let turnId: string;
    try {
      turnId = await this.codex.startTurn(sessionId, prompt, input.cwd, { model: input.model, effort: input.effort, imagePaths: input.images?.map((image) => image.path), readOnly: input.strictReadOnly || input.mode === "read", workspaceWrite, writableRoots });
    } catch (error) {
      if (!input.sessionId) throw error;
      await this.codex.resumeThread(sessionId, input.cwd);
      turnId = await this.codex.startTurn(sessionId, prompt, input.cwd, { model: input.model, effort: input.effort, imagePaths: input.images?.map((image) => image.path), readOnly: input.strictReadOnly || input.mode === "read", workspaceWrite, writableRoots });
    }
    const ref = { runtimeId: this.id, sessionId, turnId } satisfies AgentExecutionRef;
    this.activeBySession.set(sessionId, ref);
    return ref;
  }

  private createFrozenServer(args: string[]): CodexAppServer {
    const server = new CodexAppServer(this.command, { experimentalApi: true, args });
    this.frozenServers.add(server);
    server.on("notification", ({ method, params }) => this.onNotification(method, params));
    server.on("request", (request: CodexServerRequest) => this.onRequest(request, server));
    return server;
  }

  private async startFrozen(input: StartAgentExecution): Promise<AgentExecutionRef> {
    const evidence = input.knowledgeEvidence!;
    if (input.sessionId) {
      const old = this.frozenBindings.get(input.sessionId);
      if (!old || old.knowledgeBaseId !== evidence.knowledgeBaseId || old.hash !== evidence.inputHash) throw new Error("不能把既有会话带入不同或未确认的冻结资料范围，请重新发起；问题已保留");
      if (this.activeBySession.has(input.sessionId)) throw new Error("此冻结资料会话仍有活动任务");
    }
    const scope = await prepareCodexFrozenScope(input);
    const args = [...masCodexConfigArgs, ...scope.profile.args];
    let server = this.createFrozenServer(args);
    let sessionId: string | undefined;
    try {
      const inherited = await activeFrozenMcpServers(server, scope.root);
      if (inherited.length) {
        // An empty TOML table merges with the user layer. Disable inherited entries before creating a thread.
        const disabled = inherited.map(name => `${JSON.stringify(name)}={enabled=false}`).join(",");
        server.stop();
        this.frozenServers.delete(server);
        server = this.createFrozenServer([...args, "-c", `mcp_servers={${disabled}}`]);
        if ((await activeFrozenMcpServers(server, scope.root)).length) {
          throw new Error("Codex 仍启用了额外的 MCP 工具，无法启动冻结任务。问题和资料已保留。");
        }
      }
      await verifyCodexRestrictedReads(server, scope.root, scope.profile.id);
      const settings = {permissions:scope.profile.id,approvalPolicy:"never" as const};
      sessionId = input.sessionId || await server.startThread(scope.root,input.model,{...settings,dynamicTools:MasCodexTools.specifications(scope.input)});
      if (input.sessionId) await server.resumeThread(sessionId,scope.root,settings);
      const id = sessionId;
      const previousServer=this.frozenSessionServers.get(id);if(previousServer&&previousServer!==server)previousServer.stop();this.frozenSessionServers.set(id,server);
      let tools: MasCodexTools;
      tools = new MasCodexTools(scope.input,()=>this.masTools.get(id)===tools && (!this.mas || Boolean(this.options.allowTools?.())));
      this.masTools.set(id,tools);
      this.frozenBindings.set(id,{knowledgeBaseId:evidence.knowledgeBaseId,hash:evidence.inputHash});
      await this.frozenCleanup.get(id)?.(); this.frozenCleanup.set(id,scope.close);
      let release!: ()=>void;
      this.frozenStarting.set(id,new Promise<void>(resolve=>{release=resolve;}));
      const prompt=input.prompt.replaceAll(evidence.file,scope.input.knowledgeEvidence!.file).replaceAll(evidence.reader,scope.input.knowledgeEvidence!.reader);
      let turnId: string;
      try { turnId = await server.startTurn(id,prompt+"\n\n只能通过 read_knowledge_evidence 读取本轮冻结资料。不能使用 shell、MCP、插件或实时知识库。",scope.root,{model:input.model,effort:input.effort,readOnly:true,permissionProfile:scope.profile.id});
      const ref={runtimeId:this.id,sessionId:id,turnId} satisfies AgentExecutionRef;this.activeBySession.set(id,ref);return ref;
      } finally {this.frozenStarting.delete(id);release();}
    } catch (error) {
      if (sessionId) {
        this.masTools.delete(sessionId);
        this.frozenCleanup.delete(sessionId);
      }
      server.stop();
      this.frozenServers.delete(server);
      await scope.close();
      throw error;
    }
  }
  private server(sessionId: string): CodexAppServer { return this.frozenSessionServers.get(sessionId) || this.codex; }

  private async startMas(input: StartAgentExecution): Promise<AgentExecutionRef> {
    const cwd = this.options.masCwd || process.env.TWH_CODEX_WORKDIR;
    if (!cwd || !path.isAbsolute(cwd)) throw new Error("商店版 Codex 缺少独立工作目录");
    const settings = { sandbox: "read-only" as const, approvalPolicy: "never" as const };
    const specifications = MasCodexTools.specifications(input);
    const sessionId = input.sessionId || await this.codex.startThread(cwd, input.model, {
      ...settings, dynamicTools: specifications,
    });
    if (this.activeBySession.has(sessionId)) throw new Error("此 Codex 会话仍有活动任务");
    if (input.sessionId) await this.codex.resumeThread(sessionId, cwd, settings);
    let tools: MasCodexTools;
    tools = new MasCodexTools(input, () => this.masTools.get(sessionId) === tools && Boolean(this.options.allowTools?.()));
    this.masTools.set(sessionId, tools);
    try {
      const qualityGate = specifications.some(tool => tool.name === "run_quality_gate") ? "质量门用 run_quality_gate 运行，并如实报告结果。" : "";
      const turnId = await this.codex.startTurn(sessionId, `${input.prompt}\n\n使用应用提供的知识工具检索和修改资料。只读任务不允许写入；路径和写入权限由应用校验。无需运行 shell 或外部程序。${qualityGate}`, cwd, {
        model: input.model, effort: input.effort, imagePaths: input.images?.map(image => image.path), readOnly: true,
      });
      const ref = { runtimeId: this.id, sessionId, turnId } satisfies AgentExecutionRef;
      this.activeBySession.set(sessionId, ref);
      return ref;
    } catch (error) { this.masTools.delete(sessionId); throw error; }
  }

  async steer(ref: AgentExecutionRef, prompt: string): Promise<void> {
    await this.server(ref.sessionId).steer(ref.sessionId, ref.turnId, prompt);
  }

  async interrupt(ref: AgentExecutionRef): Promise<void> {
    this.masTools.delete(ref.sessionId);
    await this.server(ref.sessionId).interrupt(ref.sessionId, ref.turnId);
  }

  async decide(_ref: AgentExecutionRef, approvalId: string | number, decision: AgentApprovalDecision): Promise<void> {
    const mapped = decision === "allow-once" ? "accept"
      : decision === "allow-for-session" ? "acceptForSession"
        : decision === "deny" ? "decline"
          : "cancel";
    if (this.frozenBindings.has(_ref.sessionId)) throw new Error("冻结资料任务不允许扩大权限");
    this.codex.respondToServerRequest(approvalId, { decision: mapped });
  }

  async recover(ref: AgentExecutionRef): Promise<AgentRecoveryState> {
    try {
      const response = await this.server(ref.sessionId).readThread(ref.sessionId);
      const thread = response?.thread || response;
      const turns: any[] = Array.isArray(thread?.turns) ? thread.turns : [];
      const turn = turns.find((entry) => entry.id === ref.turnId) || turns.at(-1);
      if (!turn) return { status: "missing" };
      if (turn.status === "completed") return { status: "completed", finalAnswer: finalAnswerOf(turn) };
      if (turn.status === "failed") return { status: "failed", error: turn.error?.message || turn.error };
      if (turn.status === "interrupted") return { status: "interrupted", error: turn.error?.message || turn.error };
      if ((this.mas || this.frozenBindings.has(ref.sessionId)) && !this.masTools.has(ref.sessionId)) {
        await this.server(ref.sessionId).interrupt(ref.sessionId, ref.turnId);
        return { status: "interrupted", error: "应用重启后已停止未完成任务，请重新发起以确认本次权限" };
      }
      this.activeBySession.set(ref.sessionId, ref);
      return { status: "running" };
    } catch (error: any) {
      return { status: "missing", error: error.message };
    } finally { if(this.frozenBindings.has(ref.sessionId)&&!this.masTools.has(ref.sessionId))this.server(ref.sessionId).stop(); }
  }

  close(): void {
    this.masTools.clear();
    this.activeBySession.clear();
    this.codex.stop(); for(const server of new Set([...this.frozenServers,...this.frozenSessionServers.values()]))server.stop();this.frozenServers.clear();this.frozenSessionServers.clear();
    for (const cleanup of this.frozenCleanup.values()) void cleanup().catch(()=>undefined);this.frozenCleanup.clear();this.frozenBindings.clear();
  }

  private onNotification(method: string, params: any): void {
    const sessionId = String(params?.threadId || params?.thread?.id || params?.turn?.threadId || "");
    const pending=this.frozenStarting.get(sessionId);if(pending){void pending.then(()=>this.onNotification(method,params));return;}
    const ref = this.activeBySession.get(sessionId);
    const eventTurnId=params?.turnId || params?.turn?.id;
    if (!ref || (eventTurnId && eventTurnId !== ref.turnId)) return;
    if (method === "item/agentMessage/delta") {
      if (typeof params?.delta === "string" && params.delta) this.emit({ ref, event: { type: "assistant.delta", messageId: String(params.itemId), text: params.delta } });
      return;
    }
    if (method.endsWith("/delta")) return;
    for (const event of codexEvents(method, params)) this.emit({ ref, event });
    if (method === "turn/completed") { this.activeBySession.delete(sessionId); this.masTools.delete(sessionId); const cleanup=this.frozenCleanup.get(sessionId); this.frozenCleanup.delete(sessionId); if(cleanup) void cleanup().catch(()=>undefined); const server=this.frozenSessionServers.get(sessionId);if(server){server.stop();this.frozenServers.delete(server);} }
  }

  private onRequest(request: CodexServerRequest, server = this.codex): void {
    const sessionId = String(request.params?.threadId || (request.params as any)?.thread?.id || (request.params as any)?.turn?.threadId || "");
    const pending=this.frozenStarting.get(sessionId);if(pending && this.frozenServers.has(server)){void pending.then(()=>this.onRequest(request,server));return;}
    const ref = this.activeBySession.get(sessionId);
    if ((this.mas || this.frozenServers.has(server)) && request.method === "item/tool/call") {
      const tools = this.masTools.get(sessionId);
      const params = request.params;
      const failed = (error: unknown) => ({ success: false, contentItems: [{ type: "inputText", text: error instanceof Error ? error.message : "工具执行失败" }] });
      if (!ref || !tools || this.frozenServers.has(server) && this.frozenSessionServers.get(sessionId)!==server || params.turnId !== ref.turnId || typeof params.tool !== "string" || typeof params.callId !== "string" || params.namespace) {
        server.respondToServerRequest(request.id, failed(new Error("工具调用不属于当前活动任务"))); return;
      }
      const { tool, callId } = params;
      const trackedRead = tool === "read_file" || tool === "read_knowledge_evidence";
      if (trackedRead) this.emit({ ref, event: { type: "tool.started", callId, toolName: tool, summary: JSON.stringify(params.arguments ?? {}).slice(0, 8000) } });
      const respond = (result: Parameters<typeof server.respondToServerRequest>[1]) => {
        const success = !!(result as { success?: boolean })?.success;
        const failure = success ? undefined : toolFailureText(result);
        if (trackedRead) this.emit({ ref, event: { type: "tool.completed", callId, toolName: tool, success, ...(failure ? { summary: failure } : {}) } });
        server.respondToServerRequest(request.id, result);
      };
      void tools.execute(tool, params.arguments, callId).then(respond, error => respond(failed(error)));
      return;
    }
    if (!ref || this.mas || this.frozenServers.has(server) || this.frozenBindings.has(sessionId)) {
      server.respondToServerRequest(request.id, { decision: "decline" });
      return;
    }
    const params = request.params || {};
    this.emit({
      ref,
      event: {
        type: "approval.requested",
        approval: {
          requestId: request.id,
          runtimeId: this.id,
          operation: String(request.method).includes("command") ? "command" : "tool",
          title: "Codex 请求执行操作",
          detail: String((params as any).reason || (params as any).command || request.method),
          method: request.method,
          params,
        },
      },
    });
  }
}

function finalAnswerOf(turn: any): string | undefined {
  return turn?.items?.slice?.().reverse().find((item: any) => item?.type === "agentMessage" && item?.phase === "final_answer")?.text;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function codexEvents(method: string, params: any): AgentRuntimeEvent[] {
  if (method === "turn/started") return [{ type: "turn.started", sessionId: String(params?.threadId || params?.turn?.threadId || ""), turnId: String(params?.turn?.id || "") }];
  if (method === "item/completed" && params?.item?.type === "agentMessage") {
    return [{ type: "assistant.message", text: String(params.item.text || ""), final: params.item.phase === "final_answer" }];
  }
  if (method === "item/started" && params?.item?.type === "commandExecution") {
    return [{ type: "tool.started", callId: String(params.item.id || params.item.command || "command"), toolName: "command", summary: params.item.command }];
  }
  if (method === "item/started" && params?.item?.type === "fileChange") {
    return [{ type: "tool.started", callId: String(params.item.id || "file-change"), toolName: "file-change", summary: "正在修改文件" }];
  }
  if (method === "item/completed" && ["commandExecution", "fileChange"].includes(params?.item?.type)) {
    return [{ type: "tool.completed", callId: String(params.item.id || params.item.command || params.item.type), toolName: params.item.type === "fileChange" ? "file-change" : "command", success: params.item.status === "completed" }];
  }
  if (method === "turn/completed") {
    const status = params?.turn?.status;
    return [{
      type: "turn.completed",
      outcome: status === "completed" ? "completed" : status === "interrupted" ? "interrupted" : "failed",
      finalAnswer: finalAnswerOf(params?.turn),
      error: params?.turn?.error?.message,
    }];
  }
  if (method === "error") return [{ type: "diagnostic", level: "error", message: params?.error?.message || "Codex 发生错误" }];
  return [];
}
