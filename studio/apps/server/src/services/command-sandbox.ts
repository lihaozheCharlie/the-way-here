import { execFile, spawn } from "node:child_process";
import { existsSync, lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { contentBase, resolveContentPath } from "@the-way-here/wiki-core";
import type { VaultConfig } from "@the-way-here/shared";

const execFileAsync = promisify(execFile);
const sandboxExecutable = "/usr/bin/sandbox-exec";
const shell = "/bin/zsh";
/** Engine tools write their summaries and audit snapshots here, so commands treat it as scratch space. */
const scratchRelative = path.join("studio", ".runtime");
const workspaceEntries = new Set(["skills", "tools", "agentInstructions"]);
const defaultTimeoutSeconds = 120;
const maxTimeoutSeconds = 600;
/** The limits of pi's own bash tool: keep the tail, where a command's verdict is. */
const maxOutputLines = 2000;
const maxOutputBytes = 50 * 1024;
const keptBytes = maxOutputBytes * 4;
const deniedPattern = /Operation not permitted|Permission denied|Could not resolve host|nodename nor servname|Network is unreachable/;

export interface CommandScope {
  /** Working directory of every command: the workspace root. */
  cwd: string;
  /** Directories a command may read in full. */
  readableRoots: string[];
  readableFiles: string[];
  /** Directories a command may change. Empty unless the run may write. */
  writableRoots: string[];
}

export interface Interpreter {
  /** Folder of the real interpreter: Apple ships a forwarder in /usr/bin that looks for a cache it may not write. */
  directory: string;
  /** The interpreter's own folders: its standard library and the packages installed for it or for the user. */
  roots: string[];
  /** The folder of the real developer commands behind the forwarders, such as git. Empty without Xcode or its command line tools. */
  tools: string;
}

export interface CommandResult {
  exitCode: number | null;
  timedOut: boolean;
  output: string;
  seconds: number;
}

export function sandboxAvailable(): boolean {
  return process.platform === "darwin" && existsSync(sandboxExecutable);
}

/** The paths the read and write tools allow, plus the scratch directory and the root configuration file. */
export function commandScope(cwd: string, config: VaultConfig, writable: boolean): CommandScope {
  const root = canonical(path.resolve(cwd));
  const base = canonical(contentBase(root, config));
  const contentPath = (entry: string) => {
    const target = canonical(resolveContentPath(root, config, entry));
    if (!inside(target, base)) throw new Error(`配置路径超出内容根：${entry}`);
    return target;
  };
  const workspacePath = (entry: string) => {
    const target = canonical(path.resolve(root, entry));
    if (!inside(target, root)) throw new Error(`配置路径通过链接超出工作区：${entry}`);
    return target;
  };
  const scope: CommandScope = { cwd: root, readableRoots: [], readableFiles: [], writableRoots: [] };
  for (const [key, value] of Object.entries(config.paths)) {
    if (typeof value !== "string" || !value) continue;
    const target = workspaceEntries.has(key) ? workspacePath(value) : contentPath(value);
    (isFile(target) ? scope.readableFiles : scope.readableRoots).push(target);
    // The engine's tools enumerate the folder that holds the Wiki and sources, so commands read
    // the whole knowledge base folder.
    if (key === "wiki") scope.readableRoots.push(path.dirname(target));
    // The engine's tests copy the folder that holds the tools and Skills, with its own configuration files.
    if (key === "tools" && inside(path.dirname(target), root) && path.dirname(target) !== root) scope.readableRoots.push(path.dirname(target));
    if (writable && (key === "wiki" || key === "sources")) scope.writableRoots.push(target);
  }
  for (const connection of config.sourceConnections ?? []) {
    scope.readableRoots.push(canonical(connection.path));
    if (writable && connection.aiWritable) scope.writableRoots.push(canonical(connection.path));
  }
  scope.readableFiles.push(path.join(root, "the-way-here.config.yaml"));
  scope.readableRoots.push(path.join(root, scratchRelative));
  if (writable) scope.writableRoots.push(path.join(root, scratchRelative));
  return scope;
}

/**
 * What commands need besides the workspace: the interpreter and its packages, and the real commands
 * behind Apple's forwarders in /usr/bin, which look for a cache folder the sandbox keeps closed.
 */
export async function interpreter(pathValue: string): Promise<Interpreter | undefined> {
  const script = [
    "import json, os, site, subprocess, sys",
    "executable = os.path.realpath(sys.executable)",
    "roots = {os.path.dirname(executable), sys.prefix, sys.base_prefix, *sys.path}",
    'for name in ("getuserbase", "getusersitepackages"):',
    "    try: roots.add(getattr(site, name)())",
    "    except Exception: pass",
    "tools = ''",
    "try:",
    "    found = subprocess.run(['/usr/bin/xcode-select', '-p'], capture_output=True, text=True, timeout=5)",
    "    if found.returncode == 0 and os.path.isfile(found.stdout.strip() + '/usr/bin/git'):",
    "        tools = os.path.realpath(found.stdout.strip() + '/usr')",
    "except Exception: pass",
    "real = []",
    "for root in roots:",
    "    if root and os.path.isdir(root):",
    "        target = os.path.realpath(root)",
    "        if target not in real: real.append(target)",
    "print(json.dumps({'directory': os.path.dirname(executable), 'roots': real, 'tools': tools}))",
  ].join("\n");
  try {
    const { stdout } = await execFileAsync("python3", ["-c", script], {
      env: { PATH: pathValue, HOME: process.env.HOME }, timeout: 10_000, maxBuffer: 1_000_000,
    });
    return JSON.parse(stdout) as Interpreter;
  } catch {
    return undefined;
  }
}

/** PATH as commands see it: the real interpreter and the real developer commands come first. */
export function commandPath(pathValue: string, found: Pick<Interpreter, "directory" | "tools"> | undefined): string {
  const front = [found?.tools && path.join(found.tools, "bin"), found?.directory].filter(entry => entry !== undefined);
  return [...front, ...pathValue.split(path.delimiter).filter(entry => entry !== "" && !front.includes(entry))].join(path.delimiter);
}

/**
 * Every directory on PATH, and the folders the commands in them link to: a linked command starts only
 * when its real location is readable.
 */
export function pathRoots(pathValue: string | undefined): string[] {
  const roots: string[] = [];
  for (const entry of pathValue?.split(path.delimiter) ?? []) {
    if (!entry || entry === "." || entry.includes("$") || !isDirectory(entry)) continue;
    const directory = canonical(entry);
    roots.push(directory);
    for (const name of readdirSync(entry)) {
      const target = linkTarget(path.join(entry, name));
      if (target && !inside(target, directory)) roots.push(path.dirname(target));
    }
  }
  return unique(roots);
}

/**
 * A macOS seatbelt profile. Nothing is allowed unless a rule says so: no network, reads limited to the
 * platform, the interpreter, PATH and the knowledge base, writes limited to what the run may change.
 */
export function seatbeltProfile(options: { scope: CommandScope; temporaryDirectory: string; extraReadableRoots: string[] }): string {
  const quote = (value: string) => JSON.stringify(value).replaceAll("$", "\\$");
  const readable = unique([...options.extraReadableRoots, ...options.scope.readableRoots]);
  const rules = [platformRules];
  // Nothing else in the user's folder is visible, not even whether a file is there.
  const home = canonical(os.homedir());
  rules.push(`(deny file-read* (subpath ${quote(home)}))`);
  // Folders above the allowed paths can be looked at but not listed: resolving a path passes through them,
  // and older Python raises instead of skipping one it may not see.
  for (const directory of ancestors([...readable, ...options.scope.readableFiles, ...options.scope.writableRoots, options.scope.cwd])) {
    rules.push(`(allow file-read-metadata file-test-existence (literal ${quote(directory)}))`);
  }
  // The working directory can be listed and resolved: a process asks for it at startup, and Python looks
  // there before every import. Only the folder itself, not its entries.
  rules.push(`(allow file-read* (require-all (literal ${quote(options.scope.cwd)}) (vnode-type DIRECTORY)))`);
  for (const root of readable) rules.push(`(allow file-read* (subpath ${quote(root)}))`);
  for (const file of options.scope.readableFiles) rules.push(`(allow file-read* (literal ${quote(file)}))`);
  // Dot entries hold repository and editor state, not knowledge a command should read.
  for (const root of options.scope.readableRoots) {
    rules.push(`(deny file-read* (regex #"^${escapeRegex(root)}/([^/]+/)*\\.[^/]+(/.*)?$"))`);
  }
  rules.push(
    '(allow file-read* file-write* (literal "/dev/null"))',
    '(allow file-read* (literal "/dev/zero") (literal "/dev/random") (literal "/dev/urandom"))',
  );
  // A command's own temporary folder is private to it, and removing a folder means listing it first.
  rules.push(`(allow file-read* file-write* (subpath ${quote(options.temporaryDirectory)}))`);
  for (const root of options.scope.writableRoots) {
    rules.push(`(allow file-write* (subpath ${quote(root)}))`);
  }
  for (const root of options.scope.writableRoots) {
    rules.push(`(deny file-write* (regex #"^${escapeRegex(root)}/([^/]+/)*\\.[^/]+(/.*)?$"))`);
  }
  rules.push("(deny network*)");
  return rules.join("\n");
}

export function commandEnvironment(scope: CommandScope, config: VaultConfig, temporaryDirectory: string, pathValue: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  // An allowlist: API keys and other secrets in the server's environment never reach a command.
  for (const key of ["HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "LC_CTYPE"]) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  env.PATH = pathValue;
  env.LANG ??= "en_US.UTF-8";
  env.TMPDIR = temporaryDirectory;
  env.THE_WAY_HERE_KNOWLEDGE_BASE = config.knowledgeBaseId;
  const contentRoot = canonical(contentBase(scope.cwd, config));
  if (contentRoot !== scope.cwd) env.THE_WAY_HERE_CONTENT_ROOT = contentRoot;
  if (process.env.TWH_BUNDLED_ENGINE) env.TWH_BUNDLED_ENGINE = process.env.TWH_BUNDLED_ENGINE;
  env.PYTHONDONTWRITEBYTECODE = "1";
  env.PYTHONIOENCODING = "utf-8";
  return env;
}

export async function runSandboxed(options: {
  scope: CommandScope;
  config: VaultConfig;
  command: string;
  timeoutSeconds: number;
  extraReadableRoots: string[];
  pathValue: string;
}): Promise<CommandResult> {
  const temporaryDirectory = await mkdtemp(path.join(realpathSync(os.tmpdir()), "twh-shell-"));
  const profile = seatbeltProfile({ scope: options.scope, temporaryDirectory, extraReadableRoots: options.extraReadableRoots });
  try {
    return await new Promise<CommandResult>((resolve, reject) => {
      const started = Date.now();
      let retained = "";
      let dropped = 0;
      let timedOut = false;
      const child = spawn(sandboxExecutable, ["-p", profile, shell, "-f", "-c", options.command], {
        cwd: options.scope.cwd,
        env: commandEnvironment(options.scope, options.config, temporaryDirectory, options.pathValue),
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      });
      const collect = (chunk: Buffer | string) => {
        retained += chunk.toString();
        // Keep only a tail: a command may print without end, and only its end is reported.
        if (retained.length > keptBytes) { dropped += retained.length - keptBytes / 2; retained = retained.slice(-keptBytes / 2); }
      };
      child.stdout!.on("data", collect);
      child.stderr!.on("data", collect);
      const timer = setTimeout(() => {
        timedOut = true;
        killGroup(child.pid);
      }, options.timeoutSeconds * 1000);
      child.once("error", error => { clearTimeout(timer); reject(error); });
      // close fires once the pipes are drained; exit can come before the last output.
      child.once("close", (code, signal) => {
        clearTimeout(timer);
        const exitCode = timedOut ? null : code ?? (signal ? 128 + (os.constants.signals[signal as NodeJS.Signals] ?? 0) : 1);
        const tail = truncate(retained, dropped);
        const output = tail.truncated ? `${tail.text}\n\n[输出过长，只保留了最后部分]` : tail.text;
        resolve({ exitCode, timedOut, output, seconds: (Date.now() - started) / 1000 });
      });
    });
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

function truncate(text: string, dropped: number): { text: string; truncated: boolean } {
  const lines = text.split("\n");
  const cutLines = lines.length > maxOutputLines;
  let kept = (cutLines ? lines.slice(-maxOutputLines) : lines).join("\n");
  if (Buffer.byteLength(kept) > maxOutputBytes) kept = lastBytes(kept, maxOutputBytes);
  return { text: kept.replace(/\n+$/, ""), truncated: dropped > 0 || cutLines || kept.length !== text.length };
}

function lastBytes(text: string, limit: number): string {
  let bytes = 0;
  let index = text.length;
  while (index > 0 && bytes <= limit) {
    const code = text.codePointAt(index - 1)!;
    const width = code > 0xffff ? 2 : 1;
    bytes += code > 0x7ff ? 3 : code > 0x7f ? 2 : 1;
    index -= width;
  }
  return text.slice(index);
}

function killGroup(pid: number | undefined): void {
  try { if (pid) process.kill(-pid, "SIGKILL"); } catch { /* the group is already gone */ }
}

/**
 * The tool pi's coding agent offers, with the same name, parameters and output limits. Execution is the
 * sandboxed one: pi's own backend starts the user's shell with the full environment and no isolation.
 */
export interface CommandRuntime {
  pathValue: string;
  extraReadableRoots: string[];
}

/** What commands need from this machine: the scratch folder, the interpreter's packages and the commands on PATH. */
export async function commandRuntime(cwd: string): Promise<CommandRuntime> {
  await mkdir(path.join(cwd, scratchRelative), { recursive: true });
  const found = await interpreter(process.env.PATH ?? "");
  const pathValue = commandPath(process.env.PATH ?? "", found);
  return { pathValue, extraReadableRoots: [...found?.roots ?? [], ...(found?.tools ? [found.tools] : []), ...pathRoots(pathValue)] };
}

export function createShellTool(options: { cwd: string; config: VaultConfig; writable: boolean }): AgentTool {
  const scope = commandScope(options.cwd, options.config, options.writable);
  let runtime: Promise<CommandRuntime> | undefined;
  const runtimeFor = () => (runtime ??= commandRuntime(options.cwd));
  const timeoutSeconds = Type.Optional(Type.Number({ minimum: 1, maximum: maxTimeoutSeconds }));
  return {
    name: "bash",
    label: "运行命令",
    description: "在工作区根目录执行一条 shell 命令，用来运行 Skills 规定的命令行工具，返回标准输出和错误输出。知识库 ID 已在 THE_WAY_HERE_KNOWLEDGE_BASE 里。命令在系统沙箱里运行：没有网络；只能读取当前知识库、Skill、工具、运行所需的系统文件和已安装的命令；只有允许写入的任务才能修改知识库目录、已授权目录和 studio/.runtime，规则、Skill、工具和配置始终只读。输出过长时只保留最后 2000 行或 50KB。临时文件放在 $TMPDIR 下（每条命令一个独立目录，命令结束后清空），不要用不带路径的 mktemp。读单个文件优先用 read_file。timeout 是秒数，不填按 120 秒，最长 600 秒。",
    parameters: Type.Object({
      command: Type.String({ minLength: 1, maxLength: 20_000, description: "要执行的 shell 命令" }),
      timeout: timeoutSeconds,
    }),
    executionMode: "sequential",
    execute: async (_callId: string, params: unknown) => {
      const { command, timeout } = params as { command: string; timeout?: number };
      const requested = timeout ?? defaultTimeoutSeconds;
      const seconds = Number.isFinite(requested) ? Math.min(Math.max(requested, 1), maxTimeoutSeconds) : defaultTimeoutSeconds;
      const ready = await runtimeFor();
      const result = await runSandboxed({ scope, config: options.config, command, timeoutSeconds: seconds, ...ready });
      const text = result.output || "（没有输出）";
      const status = result.timedOut
        ? `命令超过 ${seconds} 秒未结束，已停止`
        : result.exitCode === 0 ? undefined : `命令以退出码 ${result.exitCode} 结束`;
      const hint = result.exitCode !== 0 && deniedPattern.test(result.output)
        ? "\n沙箱限制：命令不能联网，也只能读写当前知识库范围；被拒绝的操作需要换成对应工具，或告诉用户这个限制。"
        : "";
      const content = status ? `${text}\n\n${status}${hint}` : text;
      return {
        content: [{ type: "text" as const, text: content }],
        details: { exitCode: result.exitCode, timedOut: result.timedOut, seconds: Math.round(result.seconds * 10) / 10, command },
        ...(status ? { isError: true } : {}),
      };
    },
  };
}

/** The platform defaults Codex's open-source seatbelt policy allows: what any process needs to start. */
const platformRules = `(version 1)
(deny default)
(allow process-exec)
(allow process-fork)
(allow signal (target same-sandbox))
(allow process-info* (target same-sandbox))
(allow file-write-data (require-all (path "/dev/null") (vnode-type CHARACTER-DEVICE)))
(allow sysctl-read
  (sysctl-name "hw.activecpu") (sysctl-name "hw.busfrequency_compat") (sysctl-name "hw.byteorder")
  (sysctl-name "hw.cacheconfig") (sysctl-name "hw.cachelinesize_compat") (sysctl-name "hw.cpufamily")
  (sysctl-name "hw.cpufrequency_compat") (sysctl-name "hw.cputype") (sysctl-name "hw.l1dcachesize_compat")
  (sysctl-name "hw.l1icachesize_compat") (sysctl-name "hw.l2cachesize_compat") (sysctl-name "hw.l3cachesize_compat")
  (sysctl-name "hw.logicalcpu_max") (sysctl-name "hw.machine") (sysctl-name "hw.model") (sysctl-name "hw.memsize")
  (sysctl-name "hw.ncpu") (sysctl-name "hw.nperflevels") (sysctl-name-prefix "hw.optional.arm.")
  (sysctl-name-prefix "hw.optional.armv8_") (sysctl-name "hw.packages") (sysctl-name "hw.pagesize_compat")
  (sysctl-name "hw.pagesize") (sysctl-name "hw.physicalcpu") (sysctl-name "hw.physicalcpu_max")
  (sysctl-name "hw.logicalcpu") (sysctl-name "hw.cpufrequency") (sysctl-name "hw.tbfrequency_compat")
  (sysctl-name "hw.vectorunit") (sysctl-name "machdep.cpu.brand_string") (sysctl-name "kern.argmax")
  (sysctl-name "kern.hostname") (sysctl-name "kern.maxfilesperproc") (sysctl-name "kern.maxproc")
  (sysctl-name "kern.osproductversion") (sysctl-name "kern.osrelease") (sysctl-name "kern.ostype")
  (sysctl-name "kern.osvariant_status") (sysctl-name "kern.osversion") (sysctl-name "kern.secure_kernel")
  (sysctl-name "kern.sysv.semmns") (sysctl-name "kern.usrstack64") (sysctl-name "kern.version")
  (sysctl-name "sysctl.proc_cputype") (sysctl-name "vm.loadavg") (sysctl-name-prefix "hw.perflevel")
  (sysctl-name-prefix "kern.proc.pgrp.") (sysctl-name-prefix "kern.proc.pid.") (sysctl-name-prefix "net.routetable."))
(allow sysctl-write (sysctl-name "kern.grade_cputype"))
(allow mach-lookup
  (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.system.opendirectoryd.membership")
  (global-name "com.apple.system.DirectoryService.libinfo_v1") (global-name "com.apple.PowerManagement.control"))
(allow ipc-posix-sem)
(allow system-mac-syscall (mac-policy-name "vnguard"))
(allow system-mac-syscall (require-all (mac-policy-name "Sandbox") (mac-syscall-number 67)))
(allow system-fsctl (fsctl-command FSIOC_CAS_BSDFLAGS))
(allow file-read* file-test-existence
  (subpath "/Library/Apple") (subpath "/Library/Filesystems/NetFSPlugins") (subpath "/Library/Preferences/Logging")
  (subpath "/private/var/db/DarwinDirectory/local/recordStore.data") (subpath "/private/var/db/timezone")
  (subpath "/usr/lib") (subpath "/usr/share") (subpath "/Library/Preferences") (subpath "/var/db") (subpath "/private/var/db")
  (subpath "/Library/Apple/System/Library/Frameworks") (subpath "/Library/Apple/System/Library/PrivateFrameworks")
  (subpath "/Library/Apple/usr/lib") (subpath "/System/Library/Extensions") (subpath "/System/Library/Frameworks")
  (subpath "/System/Library/PrivateFrameworks") (subpath "/System/Library/SubFrameworks") (subpath "/System/iOSSupport/System/Library/Frameworks")
  (subpath "/System/iOSSupport/System/Library/PrivateFrameworks") (subpath "/System/iOSSupport/System/Library/SubFrameworks"))
(allow file-map-executable
  (subpath "/Library/Apple/System/Library/Frameworks") (subpath "/Library/Apple/System/Library/PrivateFrameworks")
  (subpath "/Library/Apple/usr/lib") (subpath "/System/Library/Extensions") (subpath "/System/Library/Frameworks")
  (subpath "/System/Library/PrivateFrameworks") (subpath "/System/Library/SubFrameworks")
  (subpath "/System/iOSSupport/System/Library/Frameworks") (subpath "/System/iOSSupport/System/Library/PrivateFrameworks")
  (subpath "/System/iOSSupport/System/Library/SubFrameworks") (subpath "/usr/lib"))
(allow file-read-metadata file-test-existence
  (literal "/etc") (literal "/tmp") (literal "/var") (literal "/private/etc/localtime"))
(allow file-read-metadata file-test-existence (path-ancestors "/System/Volumes/Data/private"))
(allow file-read* file-test-existence (literal "/"))
(allow file-read* file-test-existence
  (literal "/dev/autofs_nowait") (literal "/private/etc/master.passwd") (literal "/private/etc/passwd")
  (literal "/private/etc/protocols") (literal "/private/etc/services"))
(allow file-read* file-test-existence file-write-data (literal "/dev/null") (literal "/dev/zero"))
(allow file-read-data file-test-existence file-write-data (subpath "/dev/fd"))
(allow file-read* (subpath "/etc") (subpath "/private/etc"))
(allow file-read* file-test-existence
  (literal "/System/Library/CoreServices") (literal "/System/Library/CoreServices/.SystemVersionPlatform.plist")
  (literal "/System/Library/CoreServices/SystemVersion.plist"))
(allow file-read-metadata (subpath "/var") (subpath "/private/var"))
(allow iokit-open (iokit-registry-entry-class "RootDomainUserClient"))
(allow file-read-data (subpath "/bin") (subpath "/sbin") (subpath "/usr/bin") (subpath "/usr/sbin") (subpath "/usr/libexec"))
(allow file-read-metadata (subpath "/bin") (subpath "/sbin") (subpath "/usr/bin") (subpath "/usr/sbin") (subpath "/usr/libexec"))
(allow file-read* (subpath "/opt/homebrew") (subpath "/usr/local/lib"))
(allow file-read* file-write* (regex "^/dev/fd/(0|1|2)$") (literal "/dev/tty"))
(allow file-read-metadata (literal "/dev") (literal "/dev/stdin") (literal "/dev/stdout") (literal "/dev/stderr"))
(allow file-read-metadata (regex "^/dev/.*$"))
(allow file-read-metadata (literal "/System/Volumes") (literal "/System/Volumes/Data") (literal "/System/Volumes/Data/Users"))`;

/** Every folder above the allowed paths. Their attributes are the price of resolving a path; nothing inside them is listed. */
function ancestors(paths: string[]): string[] {
  const found = new Set<string>();
  for (const target of paths) {
    for (let current = path.dirname(target); ; current = path.dirname(current)) {
      found.add(current);
      if (current === path.dirname(current)) break;
    }
  }
  return [...found];
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function isFile(target: string): boolean {
  try { return statSync(target).isFile(); } catch { return false; }
}

function isDirectory(target: string): boolean {
  try { return statSync(target).isDirectory(); } catch { return false; }
}

function linkTarget(file: string): string | undefined {
  try { return lstatSync(file).isSymbolicLink() ? realpathSync(file) : undefined; } catch { return undefined; }
}

function inside(target: string, root: string): boolean {
  return target === root || target.startsWith(`${root}${path.sep}`);
}

function canonical(target: string): string {
  const resolved = path.resolve(target);
  try { return realpathSync(resolved); } catch { return resolved; }
}
