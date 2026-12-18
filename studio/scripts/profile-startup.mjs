import { chromium } from '@playwright/test';
import { spawn, spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

// 启动剖析：从起服务到第一屏画出来，每一秒花在哪。用的是真实构建和匿名演示库的副本。
//   量三段：服务起好用了多久（进程启动到就绪，桌面版里这段时间窗口都还没出来）、
//   第一屏等哪些接口各等多久、从打开页面到真正的界面画出来用了多久。
// 用法：先在要量的 studio/ 里 pnpm build，再
//   node scripts/profile-startup.mjs --studio <studio 目录> [--web <界面构建目录>] [--codex real|off] [--route /] [--runs 3] [--json] [--requests]
// --codex real 用这台机器上的 Codex 命令（装了的机器上才是用户实际会遇到的情况）；off 指到一个不存在的程序上。
const args = process.argv.slice(2);
const arg = (name, fallback) => { const at = args.indexOf(name); return at < 0 ? fallback : args[at + 1]; };
const studio = arg('--studio') ? path.resolve(arg('--studio')) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const codex = arg('--codex', 'real'), route = arg('--route', '/'), runs = Number(arg('--runs', '3'));
const web = arg('--web') ? path.resolve(arg('--web')) : path.join(studio, 'apps/web/dist');
// --workspace <目录>：用一份现成的工作区（已经写好配置），不再拷演示库；量完不删它，由调用方处理。
const workspace = arg('--workspace') ? path.resolve(arg('--workspace')) : undefined;
if (!['real', 'off'].includes(codex)) { console.error('--codex real|off'); process.exit(2); }

const copyable = source => !['.runtime', '__pycache__', '.DS_Store', 'node_modules'].includes(path.basename(source));
const workspaceSource = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

async function startServer() {
  const root = workspace ? await realpath(workspace) : await realpath(await mkdtemp(path.join(os.tmpdir(), 'twh-startup-')));
  if (workspace) {
    const env = { ...process.env, THE_WAY_HERE_VAULT: root, THE_WAY_HERE_WEB_ROOT: web, TWH_APP_CACHE_ROOT: path.join(root, 'cache'), TWH_TEST_STATE_ROOT: path.join(root, 'state') };
    if (codex === 'off') env.TWH_CODEX_COMMAND = path.join(root, 'no-codex'); else delete env.TWH_CODEX_COMMAND;
    delete env.THE_WAY_HERE_DEV; delete env.THE_WAY_HERE_DESKTOP_TOKEN;
    return await launch(root, env);
  }
  await cp(path.join(workspaceSource, 'vault/demo'), path.join(root, 'vault/demo'), { recursive: true, filter: copyable });
  await cp(path.join(workspaceSource, 'knowledge-engine'), path.join(root, 'knowledge-engine'), { recursive: true, filter: copyable });
  await writeFile(path.join(root, 'AGENTS.md'), 'Anonymous startup profile workspace.');
  // 和正式安装一样：两种运行方式都开着，没有配第三方模型。
  await writeFile(path.join(root, 'the-way-here.config.yaml'), `version: 3
defaultKnowledgeBase: demo
paths:
  skills: knowledge-engine/skills
  tools: knowledge-engine/tools
  agentInstructions: AGENTS.md
knowledgeBases:
  demo:
    name: 匿名启动演示
    paths:
      wiki: vault/demo/wiki
      sources: vault/demo/sources
agents:
  runtimes:
    codex:
      enabled: true
      command: codex
    pi:
      enabled: true
validation:
  commands: []
`);
  return await launch(root, { ...process.env, THE_WAY_HERE_VAULT: root, THE_WAY_HERE_KNOWLEDGE_BASE: 'demo', THE_WAY_HERE_PORT: '0', THE_WAY_HERE_WEB_ROOT: web, TWH_APP_CACHE_ROOT: path.join(root, 'cache'), TWH_TEST_STATE_ROOT: path.join(root, 'state') });
}

// 起服务进程，等到它报出地址。stop() 关掉它；不是调用方给的目录就一并删掉。
// 脚本自己出错退出时也把服务带上：不然它会带着 Codex 的子进程一直留着。
const spawned = new Set();
process.on('exit', () => { for (const child of spawned) if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM'); });
async function launch(root, base) {
  const env = { ...base, THE_WAY_HERE_PORT: '0' };
  if (codex === 'off') env.TWH_CODEX_COMMAND = path.join(root, 'no-codex'); else delete env.TWH_CODEX_COMMAND;
  delete env.THE_WAY_HERE_DEV; delete env.THE_WAY_HERE_DESKTOP_TOKEN;
  const started = performance.now();
  const server = spawn(process.execPath, [path.join(studio, 'apps/server/dist/index.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  spawned.add(server);
  let log = '';
  server.stderr.on('data', data => { log += data; });
  const origin = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server did not become ready: ${log.slice(-2000)}`)), 60000);
    server.once('error', error => { clearTimeout(timer); reject(error); });
    server.once('exit', () => { clearTimeout(timer); reject(new Error(`server exited: ${log.slice(-2000)}`)); });
    server.stdout.on('data', data => { log += data; const ready = log.match(/TWH_READY (http:\/\/127\.0\.0\.1:\d+)/); if (ready) { clearTimeout(timer); resolve(ready[1]); } });
  });
  const readyMs = performance.now() - started;
  const stop = async () => {
    if (server.exitCode !== null || server.signalCode !== null) return;
    const exited = once(server, 'exit');
    const timer = setTimeout(() => server.kill('SIGKILL'), 5000);
    server.kill('SIGTERM');
    try { await exited; } finally { clearTimeout(timer); }
    if (!workspace) await rm(root, { recursive: true, force: true });
  };
  // 服务起好之后底下挂着的子进程。没选 Codex 的人启动应用时不该看到 codex app-server。
  const children = () => {
    const pids = spawnSync('pgrep', ['-P', String(server.pid)], { encoding: 'utf8' }).stdout.trim().split(/\s+/).filter(Boolean);
    return pids.map(pid => spawnSync('ps', ['-o', 'command=', '-p', pid], { encoding: 'utf8' }).stdout.trim().split(' ').slice(-2).join(' '));
  };
  return { origin, readyMs, stop, children, log: () => log };
}

const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const round = value => Math.round(value);
let browser, failure;
const results = [], serverTimes = [];
const logs = [];
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  // 每一轮都重新起服务：量的是冷启动，上一轮问到的东西不会留在这一轮里。
  for (let at = 0; at < runs; at++) {
    const server = await startServer();
    logs.push(server.log());
    serverTimes.push(server.readyMs);
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    await context.addInitScript(() => {
      localStorage.setItem('the-way-here.model-onboarding.dismissed', 'true');
      localStorage.setItem('the-way-here.model-onboarding.confirmed', 'true');
    });
    const page = await context.newPage();
    const requests = [];
    // 以请求对象为键记下每个接口的开始、完成和耗时；同一条流水线里同一个地址问两次也不会串。
    const entries = new Map();
    const label = request => { const url = new URL(request.url()); return url.pathname + url.search; };
    page.on('request', request => { if (request.url().includes('/api/')) entries.set(request, { url: label(request), start: performance.now() }); });
    page.on('requestfinished', async request => { const entry = entries.get(request); if (!entry) return; const timing = request.timing(); entry.ms = Math.max(0, timing.responseEnd - timing.requestStart); entry.ttfb = Math.max(0, timing.responseStart - timing.requestStart); });
    page.on('requestfailed', request => { const entry = entries.get(request); if (entry) entry.failed = true; });
    const navigation = performance.now();
    await page.goto(server.origin + route, { waitUntil: 'domcontentloaded' });
    const domContentLoaded = performance.now() - navigation;
    // 两个时刻：外壳画出来（侧栏或手记的舞台，不等知识库），和能用（知识库到手：切换知识库的入口在了）。
    await page.waitForFunction(() => document.querySelector('.desktop-sidebar, .book-viewport') || document.querySelector('.knowledge-base-error'), null, { timeout: 60000 });
    const shell = performance.now() - navigation;
    await page.waitForFunction(() => document.querySelector('.global-kb-trigger, .book-stage .shelf .bk, .knowledge-base-error'), null, { timeout: 120000 });
    const ready = performance.now() - navigation;
    await page.waitForLoadState('networkidle').catch(() => {});
    const idle = performance.now() - navigation;
    const all = [...entries.values()];
    const finished = all.filter(item => item.ms !== undefined).map(item => ({ url: item.url, ms: round(item.ms), ttfb: round(item.ttfb), afterNavigation: round(item.start - navigation) })).sort((a, b) => a.afterNavigation - b.afterNavigation);
    results.push({ serverReady: round(server.readyMs), domContentLoaded: round(domContentLoaded), shell: round(shell), ready: round(ready), idle: round(idle), childProcesses: server.children(), requests: finished, unfinished: all.filter(item => item.ms === undefined).map(item => item.url) });
    await context.close();
    await server.stop();
    console.log(`run ${at + 1}: server ready ${round(server.readyMs)} ms · DOM ${round(domContentLoaded)} ms · shell ${round(shell)} ms · usable ${round(ready)} ms · idle ${round(idle)} ms · child processes after startup: ${server.children().join(', ') || 'none'}`);
  }
} catch (error) {
  failure = error; console.error(error.message);
} finally {
  await browser?.close().catch(() => {});
}
// 服务端的请求日志带每个接口用了多久，和浏览器看到的对得上。
const serverRequests = logs.flatMap((log, index) => [...log.matchAll(/"reqId":"([^"]+)".*"responseTime":([0-9.]+).*"msg":"request completed"/g)].map(match => ({ run: index + 1, id: match[1], ms: Math.round(Number(match[2])) })));
const summary = {
  studio, web, codex, route, runs: results.length,
  serverReadyMs: median(serverTimes),
  domContentLoaded: median(results.map(item => item.domContentLoaded)),
  shell: median(results.map(item => item.shell)),
  usable: median(results.map(item => item.ready)),
  idle: median(results.map(item => item.idle)),
  slowest: [...(results[0]?.requests ?? [])].sort((a, b) => b.ms - a.ms).slice(0, 8).map(({ url, ms, ttfb, afterNavigation }) => ({ url, ms, ttfb, afterNavigation })),
  requestCount: results[0]?.requests.length,
};
console.log(`\nserver ready ${summary.serverReadyMs} ms · DOM ${summary.domContentLoaded} ms · shell ${summary.shell} ms · usable ${summary.usable} ms · idle ${summary.idle} ms (median of ${summary.runs}, codex ${codex})`);
console.log(`server ${studio}\nweb ${web}`);
if (args.includes('--requests')) for (const item of results[0].requests) console.log(`  +${String(item.afterNavigation).padStart(6)} ms  ${String(item.ms).padStart(6)} ms  ${item.url}`);
for (const item of summary.slowest) console.log(`  ${String(item.ms).padStart(6)} ms (first byte ${item.ttfb} ms, asked at +${item.afterNavigation} ms)  ${item.url}`);
if (arg('--json', false)) { const out = path.join(studio, '.impeccable/reviews/startup', `profile-${codex}-${new Date().toISOString().slice(11, 19).replaceAll(':', '')}.json`); await mkdir(path.dirname(out), { recursive: true }); await writeFile(out, JSON.stringify({ ...summary, results, serverRequests }, null, 1)); console.log(`details in ${out}`); }
process.exit(failure ? 2 : 0);
