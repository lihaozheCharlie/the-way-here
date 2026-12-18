import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { accessSync, constants, realpathSync } from "node:fs";
import readline from "node:readline";
import type { AgentModelOption, AgentReasoningEffort } from "@the-way-here/shared";

interface RpcMessage {
  id?: number | string;
  method?: string;
  params?: any;
  result?: any;
  error?: { code?: number; message?: string; data?: unknown };
}

interface PendingRequest {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

export interface CodexServerRequest {
  id: number | string;
  method: string;
  params: Record<string, unknown>;
}

export interface CodexDynamicTool {
  type: "function"; name: string; description: string; inputSchema: unknown;
}
export interface CodexRestrictedReadAccess { type: "restricted"; includePlatformDefaults: true; readableRoots: string[] }
export interface StartTurnOptions { model?: string; effort?: AgentReasoningEffort; imagePaths?: string[]; readOnly?: boolean; readOnlyAccess?: CodexRestrictedReadAccess; permissionProfile?: string; workspaceWrite?: boolean; writableRoots?: string[] }
export function codexSandboxPolicy(options: StartTurnOptions): Record<string, unknown> | undefined {
  if (options.permissionProfile) { if (options.readOnlyAccess || options.workspaceWrite || !options.readOnly || !/^twh-frozen-[a-f0-9]+$/.test(options.permissionProfile)) throw new Error("冻结权限profile不能混用或降级sandbox策略"); return undefined; }
  if (options.readOnlyAccess && (options.readOnlyAccess.type !== "restricted" || options.readOnlyAccess.includePlatformDefaults !== true || !options.readOnly || options.workspaceWrite || !options.readOnlyAccess.readableRoots.length || options.readOnlyAccess.readableRoots.some(root => !root.startsWith("/") || root === "/"))) throw new Error("冻结资料需要显式受限只读目录，不能降级权限");
  return options.readOnly ? { type: "readOnly", ...(options.readOnlyAccess ? {access: options.readOnlyAccess} : {}) } : options.workspaceWrite ? { type: "workspaceWrite", writableRoots: options.writableRoots || [], excludeTmpdirEnvVar: true, excludeSlashTmp: true } : undefined;
}
export interface CodexThreadOptions {
  dynamicTools?: CodexDynamicTool[];
  config?: Record<string, unknown>;
  sandbox?: "read-only";
  permissions?: string;
  approvalPolicy?: "never";
}

function resolveExecutable(command: string): string {
  try {
    if (command.includes("/") || command.includes("\\")) return realpathSync(command);
    const lookup = spawnSync(process.platform === "win32" ? "where" : "which", [command], { encoding: "utf8" });
    const located = lookup.status === 0 ? lookup.stdout.trim().split(/\r?\n/)[0] : undefined;
    return located ? realpathSync(located) : command;
  } catch {
    return command;
  }
}

export class CodexAppServer extends EventEmitter {
  private readonly command: string;
  private process?: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private pending = new Map<number | string, PendingRequest>();
  private ready?: Promise<void>;

  constructor(command = "codex", private readonly options: { experimentalApi?: boolean; args?: string[] } = {}) {
    super();
    // Resolve symlinks so Codex can locate companion executables installed
    // beside the real binary (not beside a user-level symlink).
    this.command = resolveExecutable(command);
  }

  static isAvailable(command = "codex"): boolean {
    return this.availability(command).available;
  }

  // Only looks the command up. Opening the app asks this for every runtime, and most people
  // never chose Codex, so nothing here may run it. Whether it actually starts shows when its
  // model list is requested.
  static availability(command = "codex"): { available: boolean; reason?: string } {
    const notFound = { available: false, reason: "未找到 Codex 命令，请选择已安装的 CLI 程序。" };
    let resolved: string;
    try { resolved = resolveExecutable(command); } catch (error) { return (error as NodeJS.ErrnoException).code === "ENOENT" ? notFound : { available: false, reason: `无法运行 Codex（${(error as NodeJS.ErrnoException).code}），请检查程序及其依赖。` }; }
    try { accessSync(resolved, constants.X_OK); } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return notFound;
      if (code === "EACCES" || code === "EPERM") return { available: false, reason: `系统拒绝执行 Codex（${code}），请检查程序权限。` };
      return { available: false, reason: `无法运行 Codex（${code}），请检查程序及其依赖。` };
    }
    return { available: true };
  }

  async start(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = this.initialize();
    return this.ready;
  }

  private async initialize(): Promise<void> {
    this.process = spawn(this.command, ["app-server", ...(this.options.args || [])], {
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });
    const lines = readline.createInterface({ input: this.process.stdout });
    lines.on("line", (line) => this.handleLine(line));
    this.process.stderr.on("data", (chunk) => this.emit("stderr", chunk.toString()));
    const child = this.process;
    const fail = (error: Error) => {
      if (this.process !== child) return false;
      for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
      this.pending.clear();
      this.process = undefined;
      this.ready = undefined;
      return true;
    };
    child.on("error", (error) => { fail(error); });
    child.stdin.on("error", (error) => { if (fail(error)) child.kill("SIGTERM"); });
    child.on("exit", (code, signal) => {
      if (fail(new Error(`Codex app-server 已退出（code=${code ?? "null"}, signal=${signal ?? "null"}）`))) this.emit("exit", { code, signal });
    });
    try {
    await this.request("initialize", {
      clientInfo: {
        name: "the_way_here",
        title: "the-way-here",
        version: "0.1.0",
      },
      ...(this.options.experimentalApi ? { capabilities: { experimentalApi: true } } : {}),
    });
    this.notify("initialized", {});
    } catch (error) {
      fail(error instanceof Error ? error : new Error(String(error)));
      child.kill("SIGTERM");
      throw error;
    }
  }

  async request<T = any>(method: string, params: Record<string, unknown>, timeoutMs = 30_000): Promise<T> {
    if (method !== "initialize") await this.start();
    if (!this.process) throw new Error("Codex app-server 尚未启动");
    const id = this.nextId++;
    const promise = new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Codex 请求超时：${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
    });
    this.process.stdin.write(`${JSON.stringify({ method, id, params })}\n`);
    return promise;
  }

  notify(method: string, params: Record<string, unknown>): void {
    if (!this.process) throw new Error("Codex app-server 尚未启动");
    this.process.stdin.write(`${JSON.stringify({ method, params })}\n`);
  }

  async listModels(): Promise<AgentModelOption[]> {
    const response = await this.request<{ data?: any[]; models?: any[] }>("model/list", {});
    const models = response.data || response.models || [];
    return models.map((model) => ({
      runtimeId: "codex" as const,
      id: String(model.id || model.model || model.slug),
      provider: "openai",
      providerDisplayName: "OpenAI",
      displayName: String(model.displayName || model.name || model.id || model.model),
      description: model.description ? String(model.description) : undefined,
      inputModalities: (Array.isArray(model.inputModalities) ? model.inputModalities.filter((value: string) => value === "text" || value === "image") : ["text", "image"]) as Array<"text" | "image">,
      supportedReasoningEfforts: (model.supportedReasoningEfforts || model.reasoningEfforts || []).map((entry: any) => String(entry.reasoningEffort || entry.effort || entry)) as AgentReasoningEffort[],
      defaultReasoningEffort: (model.defaultReasoningEffort || model.defaultEffort) as AgentReasoningEffort | undefined,
    })).filter((model) => model.id);
  }

  async readThread(threadId: string): Promise<any> {
    return this.request("thread/read", { threadId, includeTurns: true });
  }

  async startThread(cwd: string, model?: string, options?: CodexThreadOptions): Promise<string> {
    const response = await this.request<{ thread: { id: string } }>("thread/start", { cwd, ...(model ? { model } : {}), ...options });
    return response.thread.id;
  }

  async resumeThread(threadId: string, cwd: string, options?: Omit<CodexThreadOptions, "dynamicTools">): Promise<void> {
    await this.request("thread/resume", { threadId, cwd, ...options });
  }

  async startTurn(threadId: string, prompt: string, cwd: string, options: StartTurnOptions = {}): Promise<string> {
    const sandboxPolicy = codexSandboxPolicy(options);
    const response = await this.request<{ turn: { id: string } }>("turn/start", {
      threadId,
      cwd,
      ...(options.model ? { model: options.model } : {}),
      ...(options.effort ? { effort: options.effort } : {}),
      ...(options.permissionProfile ? { permissions: options.permissionProfile, approvalPolicy: "never" } : sandboxPolicy ? { sandboxPolicy, approvalPolicy: "never" } : {}),
      input: [{ type: "text", text: prompt }, ...(options.imagePaths || []).map((imagePath) => ({ type: "localImage", path: imagePath }))],
    });
    return response.turn.id;
  }

  async steer(threadId: string, turnId: string, prompt: string): Promise<void> {
    await this.request("turn/steer", {
      threadId,
      turnId,
      input: [{ type: "text", text: prompt }],
    });
  }

  async interrupt(threadId: string, turnId: string): Promise<void> {
    await this.request("turn/interrupt", { threadId, turnId });
  }

  respondToServerRequest(requestId: number | string, result: Record<string, unknown>): void {
    if (!this.process) throw new Error("Codex app-server 尚未启动");
    this.process.stdin.write(`${JSON.stringify({ id: requestId, result })}\n`);
  }

  stop(): void {
    this.process?.kill("SIGTERM");
  }

  private handleLine(line: string): void {
    let message: RpcMessage;
    try {
      message = JSON.parse(line);
    } catch {
      this.emit("protocolError", { line });
      return;
    }
    if (message.id !== undefined && !message.method) {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message || "Codex 请求失败"));
      else pending.resolve(message.result);
      return;
    }
    if (message.id !== undefined && message.method) {
      this.emit("request", {
        id: message.id,
        method: message.method,
        params: message.params || {},
      } satisfies CodexServerRequest);
      return;
    }
    if (message.method) this.emit("notification", { method: message.method, params: message.params || {} });
  }
}
