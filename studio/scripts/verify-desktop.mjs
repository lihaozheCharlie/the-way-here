import { _electron as electron, expect } from '@playwright/test';
import { cp, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { launchInstalledApp } from './installed-app-session.mjs';

// Pair with verify-web.mjs: exercise the current shared UI over native IPC,
// without relying on the retired connection-management panel or HTTP transport.
const studio = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'twh-app-parity-')));
const original = await realpath(await mkdtemp(path.join(os.tmpdir(), 'twh-parity-original-')));
let app, pid, stateRoot;
const errors = [];
const installedExecutable = process.env.TWH_DESKTOP_EXECUTABLE;

// A window-drag region takes real mouse clicks and hands them to the window, while scripted
// clicks still land, so this script cannot feel it. Read the regions instead: each drag layer
// adds to them and each no-drag layer removes, in document order.
async function expectControlsReachable(page) {
  const { stuck, cornerDraggable } = await page.evaluate(() => {
    const layers = [...document.querySelectorAll('*')].flatMap(element => {
      const region = getComputedStyle(element).webkitAppRegion;
      if (region !== 'drag' && region !== 'no-drag') return [];
      const { x, y, width, height } = element.getBoundingClientRect();
      return width && height ? [{ region, box: { x, y, width, height } }] : [];
    });
    const inside = (point, box) => point.x >= box.x && point.x < box.x + box.width && point.y >= box.y && point.y < box.y + box.height;
    const draggable = point => { let last; for (const layer of layers) if (inside(point, layer.box)) last = layer; return last?.region === 'drag'; };
    const stuck = [];
    for (const element of document.querySelectorAll('button, a[href], input, select, textarea, [role="button"]')) {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      if (!box.width || !box.height || style.visibility === 'hidden' || style.pointerEvents === 'none') continue;
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      if (point.x < 0 || point.y < 0 || point.x >= innerWidth || point.y >= innerHeight) continue;
      if (draggable(point)) stuck.push(element.getAttribute('aria-label') || element.textContent.trim().slice(0, 20) || element.tagName);
    }
    return { stuck, cornerDraggable: draggable({ x: 1, y: 1 }) };
  });
  if (stuck.length) throw new Error(`Controls inside window-drag regions: ${stuck.join(' | ')}`);
  if (!cornerDraggable) throw new Error('No desk left to drag the window by');
}
try {
  const filter = file => !['.runtime', '__pycache__', '.DS_Store'].includes(path.basename(file));
  await cp(path.join(studio, '../vault/demo'), path.join(root, 'vault/demo'), { recursive: true, filter });
  await cp(path.join(studio, '../knowledge-engine'), path.join(root, 'knowledge-engine'), { recursive: true, filter });
  await writeFile(path.join(root, 'AGENTS.md'), 'Anonymous platform parity verification.');
  await writeFile(path.join(root, 'the-way-here.config.yaml'), `version: 3
defaultKnowledgeBase: demo
knowledgeBases:
  demo:
    name: 匿名兼容验收
    paths:
      wiki: vault/demo/wiki
      sources: vault/demo/sources
agents:
  runtimes:
    codex:
      enabled: false
    pi:
      enabled: false
validation:
  commands: []
`);
  const originalText = '# 平台兼容样例\n\n匿名原文，验证移除入口不会删除文件。';
  await writeFile(path.join(original, '平台兼容样例.md'), originalText);
  const env = { ...process.env, THE_WAY_HERE_VAULT: root, THE_WAY_HERE_KNOWLEDGE_BASE: 'demo', TWH_APP_CACHE_ROOT: path.join(root, 'cache') };
  delete env.THE_WAY_HERE_DEV;
  delete env.THE_WAY_HERE_DESKTOP_TOKEN;
  delete env.ELECTRON_RUN_AS_NODE;
  const profile = path.join(root, 'profile');
  const launch = () => installedExecutable
    ? launchInstalledApp(installedExecutable, profile, env)
    : electron.launch({ args: [path.join(studio, 'apps/desktop'), '--diagnostics', `--user-data-dir=${profile}`], env, timeout: 60000 });
  app = await launch();
  pid = app.process?.().pid;
  const page = app.page ?? await app.firstWindow();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForURL('**/');
  const origin = new URL(page.url()).origin;
  expect(new URL(origin).hostname).toMatch(/^workspace-[a-f0-9]+\.localhost$/);
  const policy = await page.evaluate(() => fetch('/api/storage/policy').then(response => response.json()));
  if (path.basename(policy.stateRoot) !== createHash('sha256').update(root).digest('hex').slice(0, 16) || path.basename(path.dirname(policy.stateRoot)) !== 'vaults') throw new Error('Unexpected test state location');
  stateRoot = policy.stateRoot;
  await expect(page.locator('.model-onboarding-dialog')).toBeVisible();
  await expectControlsReachable(page);
  await page.getByRole('button', { name: '稍后配置', exact: true }).click();
  await page.getByRole('checkbox', { name: '不再提醒我', exact: true }).check();
  await page.getByRole('button', { name: '稍后配置', exact: true }).click();
  const stage = page.locator('.book-stage');
  for (const [route, id] of [['/', 'now'], ['/questions', 'talks'], ['/sources', 'logs'], ['/knowledge', 'know'], ['/insights', 'insight'], ['/timeline', 'timeline'], ['/letters', 'letters'], ['/relationships', 'people'], ['/predict-self', 'future'], ['/dreams', 'dream']]) {
    await page.goto(`${origin}/toc`);
    await expect(stage).toHaveAttribute('data-book-page', 'toc');
    await page.evaluate(to => { history.pushState({}, '', to); window.dispatchEvent(new PopStateEvent('popstate')); }, route);
    await expect(stage).toHaveAttribute('data-book-page', id);
    await expectControlsReachable(page);
    for (const tab of ['now', 'talks', 'logs', 'know', 'dream']) await expect(page.locator(`#main-navigation [data-tab="${tab}"]`)).toBeVisible();
  }
  await page.goto(`${origin}/sources/files`);
  await expect(page.locator('.source-connections article, .source-connections label, .source-connections-popover')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /断开连接|确认断开|连接原始目录/ })).toHaveCount(0);
  if (!installedExecutable) {
    // Stub only the OS picker/permission dialog, keeping the actual bridge and runtime.
    await app.evaluate(({ dialog }, directory) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] });
      dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });
    }, original);
    await page.getByRole('button', { name: '打开文件夹…', exact: true }).click();
    await page.getByRole('button', { name: '平台兼容样例.md', exact: true }).click();
    await expect(page.locator('.source-preview')).toContainText('匿名原文');
    const connections = await page.evaluate(() => fetch('/api/source-connections').then(response => response.json()));
    expect(connections).toHaveLength(1);
    const node = page.getByRole('tree', { name: '文件夹树' }).locator(`[data-folder="外部来源/${connections[0].id}"]`);
    await node.hover();
    await node.getByRole('button', { name: /更多文件夹操作/ }).click();
    await expect(page.getByRole('menuitem', { name: '重命名', exact: true })).toHaveCount(0);
    await expect(page.getByText('只移除入口，不会删除磁盘上的文件', { exact: true })).toBeVisible();
    await page.getByRole('menuitem', { name: '从列表移除', exact: true }).click();
    await expect(node).toHaveCount(0);
    expect(await readFile(path.join(original, '平台兼容样例.md'), 'utf8')).toBe(originalText);
    await app.evaluate(({ Menu }) => {
      const file = Menu.getApplicationMenu().items.find(item => item.label === '文件');
      const item = file.submenu.items.find(item => item.label === '导入生活记录…');
      if (item.accelerator !== 'CmdOrCtrl+O') throw new Error('Import accelerator changed');
      item.click();
    });
    const dialog = page.getByRole('dialog', { name: '带一段记录进来', exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.import-type-grid > button')).toHaveCount(3);
    await page.keyboard.press('Escape');
    console.log('PASS: App IPC shares Web routes, folder open/remove semantics and three import types; native Cmd/Ctrl+O opens import.');
  }
  expect(errors).toEqual([]);
  const savedSettings = await page.evaluate(async () => {
    const response = await fetch('/api/agent-settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ runtimeId: 'codex', codex: { model: 'gpt-6.1-sol', effort: 'high' }, thirdParty: { providerId: 'deepseek', model: 'deepseek-v4-pro', effort: 'high', apiKey: 'anonymous-restart-fixture' } }) });
    if (!response.ok) throw new Error('Failed to save anonymous AI settings');
    return response.json();
  });
  const settingsFile = path.join(stateRoot, 'agent-settings.json');
  const encryptedSettings = await readFile(settingsFile, 'utf8');
  expect(JSON.parse(encryptedSettings).version).toBe(3);
  expect(encryptedSettings).not.toContain('anonymous-restart-fixture');
  await app.close();
  app = undefined;
  app = await launch();
  pid = app.process?.().pid;
  const restarted = app.page ?? await app.firstWindow();
  await restarted.waitForURL('**/');
  expect(await restarted.evaluate(() => fetch('/api/agent-settings').then(response => response.json()))).toEqual(savedSettings);
  expect(await readFile(settingsFile, 'utf8')).toBe(encryptedSettings);
  console.log('PASS: desktop restarts with encrypted AI settings, preserving model choices and ciphertext.');

} finally {
  try {
    const pids = app && !installedExecutable ? await app.evaluate(({ app }) => app.getAppMetrics().map(item => item.pid)).catch(() => [pid]) : [];
    await app?.close();
    const alive = value => { try { process.kill(value, 0); return true; } catch { return false; } };
    const deadline = Date.now() + 5000;
    while (pids.some(alive) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
    if (pids.some(alive)) throw new Error('Verification App or child process is still running');
  } finally {
    if (stateRoot) await rm(stateRoot, { recursive: true, force: true });
    await rm(root, { recursive: true, force: true });
    await rm(original, { recursive: true, force: true });
  }
  console.log('Verification App and anonymous state cleaned up.');
}
