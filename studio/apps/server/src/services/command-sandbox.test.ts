import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { VaultConfig } from "@the-way-here/shared";
import {
  commandEnvironment,
  commandPath,
  commandRuntime,
  commandScope,
  createShellTool,
  interpreter,
  pathRoots,
  runSandboxed,
  sandboxAvailable,
  seatbeltProfile,
  type CommandResult,
  type CommandRuntime,
} from "./command-sandbox.js";

const roots: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

const enginePaths = { wiki: "demo/wiki", sources: "demo/sources", skills: "knowledge-engine/skills", tools: "knowledge-engine/tools", agentInstructions: "AGENTS.md" };
function config(paths: VaultConfig["paths"] = enginePaths, extra: Partial<VaultConfig> = {}): VaultConfig {
  return {
    version: 3, name: "Demo", knowledgeBaseId: "demo", knowledgeBases: [{ id: "demo", name: "Demo" }], adapter: "personal-growth",
    paths, views: {}, agents: { defaultRuntime: "pi", runtimes: { codex: { enabled: false, command: "codex", transport: "stdio" }, pi: { enabled: true, providers: [] } } },
    validation: { commands: [] }, ...extra,
  };
}

async function temporary(prefix: string): Promise<string> {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), prefix)));
  roots.push(root);
  return root;
}

async function workspace(root = ""): Promise<string> {
  root ||= await temporary("twh-shell-scope-");
  for (const dir of ["demo/wiki", "demo/sources", "demo/predictions", "knowledge-engine/skills", "knowledge-engine/tools"]) {
    await mkdir(path.join(root, dir), { recursive: true });
  }
  await writeFile(path.join(root, "AGENTS.md"), "# 规则\n");
  return root;
}

const runtimes = new Map<string, Promise<CommandRuntime>>();
/** Commands run with what the tool gives them: the interpreter's folders and the PATH the tool builds. */
function run(cwd: string, writable: boolean, command: string, timeoutSeconds = 30, vault = config()): Promise<CommandResult> {
  if (!runtimes.has(cwd)) runtimes.set(cwd, commandRuntime(cwd));
  return runtimes.get(cwd)!.then(runtime => runSandboxed({ scope: commandScope(cwd, vault, writable), config: vault, command, timeoutSeconds, ...runtime }));
}

const shown = (result: { content: unknown }) => (result.content as Array<{ text: string }>).map(item => item.text).join("\n");

describe("command scope", () => {
  it("reads the knowledge base folder and the engine, and writes only what a write run may change", async () => {
    const root = await workspace();
    const scope = commandScope(root, config(), true);
    expect(scope.cwd).toBe(root);
    // The engine's tools enumerate the folder that holds the Wiki, and its tests copy the one that holds the tools.
    expect(scope.readableRoots).toEqual(["demo/wiki", "demo", "demo/sources", "knowledge-engine/skills", "knowledge-engine/tools", "knowledge-engine", "studio/.runtime"].map(entry => path.join(root, entry)));
    expect(scope.readableFiles).toEqual([path.join(root, "AGENTS.md"), path.join(root, "the-way-here.config.yaml")]);
    expect(scope.writableRoots).toEqual(["demo/wiki", "demo/sources", "studio/.runtime"].map(entry => path.join(root, entry)));
  });

  it("gives a read run nothing to write", async () => {
    const root = await workspace();
    expect(commandScope(root, config(), false).writableRoots).toEqual([]);
  });

  it("reads every authorized folder and writes only those the user opened for AI changes", async () => {
    const container = await temporary("twh-shell-connections-");
    const root = await workspace(path.join(container, "workspace"));
    const connection = (id: string, folder: string, aiWritable: boolean) => ({ id, name: folder, path: path.join(container, folder), autoBuild: false, aiWritable });
    const connections = config(enginePaths, { sourceConnections: [connection("c1", "notes", true), connection("c2", "archive", false)] });
    const write = commandScope(root, connections, true);
    expect(write.readableRoots).toEqual(expect.arrayContaining([path.join(container, "notes"), path.join(container, "archive")]));
    expect(write.writableRoots).toEqual([path.join(root, "demo/wiki"), path.join(root, "demo/sources"), path.join(container, "notes"), path.join(root, "studio/.runtime")]);
    const read = commandScope(root, connections, false);
    expect(read.readableRoots).toEqual(expect.arrayContaining([path.join(container, "archive")]));
    expect(read.writableRoots).toEqual([]);
  });

  it("never opens the whole workspace when the engine sits in its root", async () => {
    const root = await workspace();
    const atRoot = config({ wiki: "demo/wiki", sources: "demo/sources", skills: "skills", tools: "tools", agentInstructions: "AGENTS.md" });
    const scope = commandScope(root, atRoot, false);
    expect(scope.readableRoots).not.toContain(root);
    expect(scope.readableRoots).toEqual(expect.arrayContaining([path.join(root, "skills"), path.join(root, "tools"), path.join(root, "demo")]));
  });

  it("refuses a configured path that leaves the content root", async () => {
    const root = await workspace();
    expect(() => commandScope(root, config({ ...enginePaths, wiki: "../elsewhere/wiki" }), false)).toThrow("配置路径超出内容根");
  });
});

describe("seatbelt profile", () => {
  const scope = {
    cwd: "/Users/demo/Workspace",
    readableRoots: ["/Users/demo/Workspace/demo"],
    readableFiles: ["/Users/demo/Workspace/AGENTS.md"],
    writableRoots: ["/Users/demo/Workspace/demo/wiki"],
  };
  const profile = (extraReadableRoots: string[] = []) => seatbeltProfile({ scope, temporaryDirectory: "/private/tmp/twh-shell-1", extraReadableRoots });
  const writeRules = (text: string) => text.match(/\(allow [^\n]*?file-write\* \(subpath "[^"]+"\)\)/g);

  it("denies everything unless a rule opens it, including the network", () => {
    const text = profile();
    expect(text).toMatch(/^\(version 1\)\n\(deny default\)/);
    expect(text).toContain("(deny network*)");
    expect(text).toContain(`(deny file-read* (subpath ${JSON.stringify(os.homedir())}))`);
  });

  it("opens reading to the scope and writing to the temporary folder and writable roots only", () => {
    const text = profile(["/opt/tool/lib"]);
    expect(text).toContain('(allow file-read* (subpath "/Users/demo/Workspace/demo"))');
    expect(text).toContain('(allow file-read* (subpath "/opt/tool/lib"))');
    expect(text).toContain('(allow file-read* (literal "/Users/demo/Workspace/AGENTS.md"))');
    expect(writeRules(text)).toEqual([
      '(allow file-read* file-write* (subpath "/private/tmp/twh-shell-1"))',
      '(allow file-write* (subpath "/Users/demo/Workspace/demo/wiki"))',
    ]);
  });

  it("lists the working folder itself and nothing else it holds", () => {
    // Two filters in one rule are alternatives, not a conjunction: without require-all every folder would be listable.
    expect(profile()).toContain('(allow file-read* (require-all (literal "/Users/demo/Workspace") (vnode-type DIRECTORY)))');
  });

  it("keeps hidden entries out of the readable folders and the writable roots", () => {
    const text = profile();
    expect(text).toContain(`(deny file-read* (regex #"^/Users/demo/Workspace/demo/([^/]+/)*\\.[^/]+(/.*)?$"))`);
    expect(text).toContain(`(deny file-write* (regex #"^/Users/demo/Workspace/demo/wiki/([^/]+/)*\\.[^/]+(/.*)?$"))`);
  });

  it("escapes pattern characters and variable references in paths", () => {
    const odd = seatbeltProfile({
      scope: { cwd: "/Users/a.b+c/Work $dir", readableRoots: ["/Users/a.b+c/Work $dir/知识库"], readableFiles: [], writableRoots: [] },
      temporaryDirectory: "/private/tmp/twh-shell-1", extraReadableRoots: [],
    });
    expect(odd).toContain('(allow file-read* (subpath "/Users/a.b+c/Work \\$dir/知识库"))');
    expect(odd).toContain('#"^/Users/a\\.b\\+c/Work \\$dir/知识库/([^/]+/)*\\.[^/]+(/.*)?$"');
  });
});

describe("command environment and PATH", () => {
  it("passes an allowlist of variables and none of the server's secrets", () => {
    vi.stubEnv("TWH_TEST_SECRET", "s3cret");
    vi.stubEnv("OPENAI_API_KEY", "anonymous-key");
    const root = "/Users/demo/Workspace";
    const env = commandEnvironment(commandScope(root, config(), false), config(), "/private/tmp/twh-shell-1", "/usr/bin:/bin");
    expect(env.TWH_TEST_SECRET).toBeUndefined();
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env).toMatchObject({ PATH: "/usr/bin:/bin", TMPDIR: "/private/tmp/twh-shell-1", THE_WAY_HERE_KNOWLEDGE_BASE: "demo", PYTHONDONTWRITEBYTECODE: "1" });
    expect(env.THE_WAY_HERE_CONTENT_ROOT).toBeUndefined();
  });

  it("tells commands which content root they serve when it differs from the workspace", () => {
    const root = "/Users/demo/Workspace";
    const env = commandEnvironment(commandScope(root, config(enginePaths, { storage: { contentRoot: "/Users/demo/Library" } }), false), config(enginePaths, { storage: { contentRoot: "/Users/demo/Library" } }), "/private/tmp/twh-shell-1", "/usr/bin:/bin");
    expect(env.THE_WAY_HERE_CONTENT_ROOT).toBe("/Users/demo/Library");
  });

  it("puts the real interpreter ahead of every other folder and drops empty entries", () => {
    expect(commandPath("/usr/bin:/x/python/bin::/bin", "/x/python/bin")).toBe("/x/python/bin:/usr/bin:/bin");
    expect(commandPath("/usr/bin::/bin", undefined)).toBe("/usr/bin:/bin");
  });

  it("adds the folders that commands on PATH link to", async () => {
    const root = await temporary("twh-shell-path-");
    const linked = path.join(root, "real", "bin");
    const direct = path.join(root, "on-path");
    await mkdir(linked, { recursive: true });
    await mkdir(direct);
    await writeFile(path.join(linked, "tool"), "");
    await symlink(path.join(linked, "tool"), path.join(direct, "tool"));
    expect(pathRoots([direct, path.join(root, "missing"), "", "."].join(path.delimiter))).toEqual([direct, linked]);
  });
});

const ready = sandboxAvailable() && (await interpreter(process.env.PATH ?? "")) !== undefined;
const real = it.skipIf(!ready);
const repository = path.resolve(import.meta.dirname, "..", "..", "..", "..", "..");

describe("commands in the macOS sandbox", () => {
  real("cannot reach the network", async () => {
    const root = await workspace();
    const result = await run(root, false, "curl --max-time 5 -sS https://example.com");
    expect(result.exitCode).not.toBe(0);
    expect(result.output).toMatch(/Could not resolve|Couldn't connect|not permitted|denied/i);
  });

  real("cannot read outside the knowledge base", async () => {
    const root = await workspace();
    const outside = await temporary("twh-shell-outside-");
    await writeFile(path.join(outside, "private.md"), "另一处的资料");
    await writeFile(path.join(root, ".secret"), "工作区根下的隐藏文件");
    const result = await run(root, true, `cat ${path.join(outside, "private.md")}; echo "outside=$?"; ls ${path.dirname(root)}; echo "parent=$?"; cat .secret; echo "hidden=$?"; ls ~; echo "home=$?"; pwd`);
    expect(result.output).toContain("outside=1");
    expect(result.output).toContain("parent=1");
    expect(result.output).toContain("hidden=1");
    expect(result.output).toContain("home=1");
    expect(result.output).not.toContain("另一处的资料");
    expect(result.output.trim().endsWith(root)).toBe(true);
  });

  real("lists the working folder and reads the knowledge base", async () => {
    const root = await workspace();
    await writeFile(path.join(root, "demo/wiki/page.md"), "知识库页面");
    await writeFile(path.join(root, "AGENTS.md"), "工作区规则");
    const result = await run(root, false, "ls; cat demo/wiki/page.md; cat AGENTS.md; cat demo/predictions/absent.md 2>&1 | head -1");
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain("knowledge-engine");
    expect(result.output).toContain("知识库页面");
    expect(result.output).toContain("工作区规则");
  });

  real("writes only where the run allows it", async () => {
    const root = await workspace();
    const open = await run(root, true, 'echo 写入 >> demo/wiki/page.md && cat demo/wiki/page.md; echo "wiki=$?"; echo x > knowledge-engine/tools/gate.py; echo "engine=$?"; mkdir demo/wiki/.git; echo "hidden=$?"; echo x > outside.md; echo "root=$?"');
    expect(open.output).toContain("写入");
    expect(open.output).toContain("wiki=0");
    expect(open.output).toContain("engine=1");
    expect(open.output).toContain("hidden=1");
    expect(open.output).toContain("root=1");
    expect(existsSync(path.join(root, "outside.md"))).toBe(false);
    const closed = await run(root, false, 'echo 写入 >> demo/wiki/page.md; echo "wiki=$?"; echo x > "$TMPDIR/scratch"; echo "temp=$?"');
    expect(closed.output).toContain("wiki=1");
    expect(closed.output).toContain("temp=0");
  });

  real("follows a knowledge base folder that links to another folder inside the workspace", async () => {
    const root = await temporary("twh-shell-linked-");
    const actual = path.join(root, "elsewhere", "demo");
    await mkdir(path.join(actual, "wiki"), { recursive: true });
    await writeFile(path.join(actual, "wiki", "page.md"), "链接库页面");
    await symlink(actual, path.join(root, "demo"));
    const result = await run(root, true, 'cat demo/wiki/page.md; echo "read=$?"; echo 新增 >> demo/wiki/page.md; echo "write=$?"');
    expect(result.output).toContain("链接库页面");
    expect(result.output).toContain("read=0");
    expect(result.output).toContain("write=0");
    expect(await readFile(path.join(actual, "wiki", "page.md"), "utf8")).toBe("链接库页面新增\n");
  });

  real("gives each command its own temporary folder and removes it afterwards", async () => {
    const root = await workspace();
    const result = await run(root, false, 'mktemp -d "$TMPDIR/scratch.XXXXXXXX" && printenv TMPDIR');
    expect(result.exitCode).toBe(0);
    const temporaryDirectory = result.output.trim().split("\n").at(-1)!;
    expect(path.basename(temporaryDirectory)).toMatch(/^twh-shell-/);
    expect(existsSync(temporaryDirectory)).toBe(false);
  });

  real("resolves the temporary folder strictly when no allowed path sits under /private", async () => {
    // A user's workspace sits under /Users, so nothing in this scope opens the folders above the temporary one.
    const found = await interpreter(process.env.PATH ?? "");
    const result = await runSandboxed({
      scope: { cwd: "/", readableRoots: [], readableFiles: [], writableRoots: [] },
      config: config(),
      command: `python3 -c '
import os
from pathlib import Path
folder = os.environ["TMPDIR"]
print(Path(folder).resolve(strict=True))
while True:
    os.lstat(folder)
    if os.path.dirname(folder) == folder: break
    folder = os.path.dirname(folder)
print(folder)
'`,
      timeoutSeconds: 30,
      extraReadableRoots: found?.roots ?? [],
      pathValue: commandPath(process.env.PATH ?? "", found?.directory),
    });
    expect(result.exitCode).toBe(0);
    const [resolved, root] = result.output.trim().split("\n");
    expect(resolved!.startsWith(`${await realpath(os.tmpdir())}${path.sep}`)).toBe(true);
    expect(root).toBe("/");
  });

  real("lets the shell write its here-documents", async () => {
    const root = await workspace();
    const result = await run(root, false, "cat <<'EOF'\n第一行\n第二行\nEOF");
    expect(result.exitCode).toBe(0);
    expect(result.output).toBe("第一行\n第二行");
  });

  real("stops a command that runs past its time limit", async () => {
    const root = await workspace();
    const result = await run(root, false, "sleep 20", 1);
    expect(result).toMatchObject({ exitCode: null, timedOut: true });
    expect(result.seconds).toBeLessThan(10);
  });

  real("keeps only the tail of a long output", async () => {
    const root = await workspace();
    const result = await run(root, false, "seq 1 5000");
    expect(result.exitCode).toBe(0);
    const lines = result.output.split("\n");
    expect(lines[0]).toBe("3002");
    expect(lines.at(-3)).toBe("5000");
    expect(lines.at(-1)).toContain("输出过长");
  });

  real("keeps the interpreter that comes first on PATH", async () => {
    // A folder of other tools may also hold a `python3`; putting it ahead of PATH would replace the chosen interpreter.
    const first = path.join(await temporary("twh-shell-python-"), "bin");
    await mkdir(first);
    const chosen = path.dirname((await run(repository, false, "python3 -c 'import sys; print(sys.executable)'")).output.trim());
    await symlink(path.join(chosen, "python3"), path.join(first, "python3"));
    vi.stubEnv("PATH", [first, process.env.PATH ?? ""].join(path.delimiter));
    const result = await run(path.join(first, "..", "workspace"), false, "command -v python3; python3 -c 'import sys; print(sys.version_info[:2])'");
    expect(result.exitCode).toBe(0);
    expect(path.dirname(result.output.split("\n")[0]!)).toBe(chosen);
  });

  real("runs the engine's tools against the bound knowledge base and keeps the others closed", async () => {
    const vault = config({ ...enginePaths, wiki: "vault/demo/wiki", sources: "vault/demo/sources" });
    const result = await run(repository, false, "python3 knowledge-engine/tools/validate_wiki_links.py; echo \"links=$?\"; ls vault/personal; echo \"other=$?\"", 30, vault);
    expect(result.output).toMatch(/files=\d+ missing=0 ambiguous=0/);
    expect(result.output).toContain("links=0");
    expect(result.output).toContain("other=1");
  });

  real("does not hand the server's environment to commands", async () => {
    const root = await workspace();
    vi.stubEnv("TWH_TEST_SECRET", "s3cret");
    const result = await run(root, false, 'printenv TWH_TEST_SECRET; echo "secret=$?"; printenv THE_WAY_HERE_KNOWLEDGE_BASE');
    expect(result.output.trim()).toBe("secret=1\ndemo");
  });
});

describe("the bash tool", () => {
  it("has the name and parameters of pi's own bash tool", () => {
    const tool = createShellTool({ cwd: "/unused", config: config(), writable: false });
    expect(tool.name).toBe("bash");
    expect(Object.keys((tool.parameters as { properties: Record<string, unknown> }).properties)).toEqual(["command", "timeout"]);
  });

  real("returns the output, a failed exit code and a command without output", async () => {
    const root = await workspace();
    const tool = createShellTool({ cwd: root, config: config(), writable: true });
    const ok = await tool.execute("c1", { command: "echo 完成" });
    expect(ok.content).toEqual([{ type: "text", text: "完成" }]);
    expect(ok.isError).toBeUndefined();
    const failed = await tool.execute("c2", { command: "false" });
    expect(failed.isError).toBe(true);
    expect(shown(failed)).toContain("命令以退出码 1 结束");
    expect(shown(await tool.execute("c3", { command: "true" }))).toBe("（没有输出）");
  });

  real("explains the sandbox when it denied an operation and stops a late command", async () => {
    const root = await workspace();
    const outside = await temporary("twh-shell-outside-");
    await writeFile(path.join(outside, "private.md"), "另一处的资料");
    const tool = createShellTool({ cwd: root, config: config(), writable: true });
    const denied = await tool.execute("c1", { command: `cat ${path.join(outside, "private.md")}` });
    expect(denied.isError).toBe(true);
    expect(shown(denied)).toContain("沙箱限制");
    expect(shown(denied)).not.toContain("另一处的资料");
    const late = await tool.execute("c2", { command: "sleep 20", timeout: 1 });
    expect(late.isError).toBe(true);
    expect(shown(late)).toContain("命令超过 1 秒未结束");
  });
});
