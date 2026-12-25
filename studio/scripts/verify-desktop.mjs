import { _electron as electron, expect } from '@playwright/test';
import { writeBookAppearance } from './book-session.mjs';
import { appendFile, cp, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { launchInstalledApp } from './installed-app-session.mjs';
import { expectControlsReachable } from './drag-regions.mjs';

// Pair with verify-web.mjs: exercise the current shared UI over native IPC,
// without relying on the retired connection-management panel or HTTP transport.
const studio = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'twh-app-parity-')));
const original = await realpath(await mkdtemp(path.join(os.tmpdir(), 'twh-parity-original-')));
let app, pid, stateRoot;
const errors = [];
const installedExecutable = process.env.TWH_DESKTOP_EXECUTABLE;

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
  await writeBookAppearance(profile);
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
  for (const [route, id] of [['/', 'now'], ['/questions', 'talks'], ['/sources', 'logs'], ['/knowledge', 'know'], ['/insights', 'insight'], ['/timeline', 'timeline'], ['/letters', 'letters'], ['/relationships', 'people'], ['/predict-self', 'futures'], ['/dreams', 'dream']]) {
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

  // 默认外观下的「理解自己」线索长卷。这一页只改了默认外观，所以要换一份没选手记外观的数据目录再启动。
  // 桌面里 Cmd+点正文链接由主进程另开一个窗口，其余操作都留在原窗口。
  await app.close();
  app = undefined;
  const plainProfile = path.join(root, 'profile-default');
  const launchPlain = () => installedExecutable
    ? launchInstalledApp(installedExecutable, plainProfile, env)
    : electron.launch({ args: [path.join(studio, 'apps/desktop'), '--diagnostics', `--user-data-dir=${plainProfile}`], env, timeout: 60000 });
  app = await launchPlain();
  pid = app.process?.().pid;
  const self = app.page ?? await app.firstWindow();
  self.setDefaultTimeout(10000);
  self.on('pageerror', error => errors.push(error.message));
  await self.waitForURL('**/');
  // 「不再提醒」记在按工作区算的状态里，换数据目录后不一定再弹；弹了才关。
  await self.locator('.model-onboarding-dialog').waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
  if (await self.locator('.model-onboarding-dialog').isVisible()) {
    await self.getByRole('button', { name: '稍后配置', exact: true }).click();
    await self.getByRole('checkbox', { name: '不再提醒我', exact: true }).check();
    await self.getByRole('button', { name: '稍后配置', exact: true }).click();
  }
  await self.goto(`${origin}/insights`);
  const chapter = self.locator('.insights-chapter').first();
  await expect(chapter).toBeVisible();
  await expectControlsReachable(self);
  const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  // 指到线索上出预览卡，Esc 收掉它。
  await self.locator('.insights-chapter .insights-sat-card, .insights-chapter .insights-chip').first().hover();
  await expect(self.getByRole('tooltip')).toBeVisible();
  await self.keyboard.press('Escape');
  await expect(self.getByRole('tooltip')).toHaveCount(0);
  await self.mouse.move(2, 2);
  // 读这一章。正文里指向别的判断的链接可能收在折叠里，先展开。
  await chapter.getByRole('button', { name: '读这条主线', exact: true }).click();
  await expect(self.getByRole('button', { name: '收起', exact: true })).toBeVisible();
  const folded = chapter.locator('.insights-read details:not([open])').filter({ has: self.locator('a[data-insights-clue]') });
  while (await folded.count()) await folded.first().locator(':scope > summary').click();
  const proseLink = chapter.locator('.insights-read a[data-insights-clue]').first();
  await expect(proseLink).toBeVisible();
  const readingTitle = (await chapter.locator('.insights-read-title').textContent()).trim();
  const before = await windows();
  // Cmd+点：另开一个窗口去这一篇的阅读器，这里读着的不动。
  const popped = app.waitForEvent('window', { timeout: 15000 });
  await proseLink.click({ modifiers: ['Meta'] });
  const opened = await popped;
  await opened.waitForURL(url => new URL(url).pathname.startsWith('/page/'), { timeout: 30000 });
  await expect(chapter.locator('.insights-read-title')).toHaveText(readingTitle);
  expect(await windows()).toBe(before + 1);
  const openedPath = new URL(opened.url()).pathname;
  await app.evaluate(({ BrowserWindow }, pathname) => { for (const win of BrowserWindow.getAllWindows()) if (new URL(win.webContents.getURL()).pathname === pathname) win.close(); }, openedPath);
  await expect.poll(windows).toBe(before);
  // 普通点击：就地换着读，不开窗口。Esc 收起后焦点回到这一章的按钮上。
  await proseLink.click();
  await expect(chapter.locator('.insights-read-title')).not.toHaveText(readingTitle);
  expect(await windows()).toBe(before);
  await self.mouse.move(2, 2);
  await self.keyboard.press('Escape');
  await expect(self.getByRole('button', { name: '收起', exact: true })).toHaveCount(0);
  await expect(chapter.getByRole('button', { name: '读这条主线', exact: true })).toBeFocused();
  // 数据刷新经桌面运行时推过来：读着一个被牵着的循环时，它的页面先被改、后被删。
  const sat = chapter.locator('.insights-sat-card').first();
  const cycleFile = path.join(root, 'vault/demo', `${await sat.getAttribute('data-insights-clue')}.md`);
  await sat.click();
  await expect(self.locator('.insights-chapter.is-open .insights-read')).toBeVisible();
  await appendFile(cycleFile, '\n\n## 桌面刷新验收\n\n这一小节是验收时追加的。\n');
  await expect(self.locator('.insights-chapter.is-open .insights-read')).toContainText('桌面刷新验收', { timeout: 20000 });
  await rm(cycleFile);
  await expect(self.locator('.insights-read')).toHaveCount(0, { timeout: 20000 });
  await expect(chapter.getByRole('button', { name: '读这条主线', exact: true })).toBeFocused();
  expect(errors).toEqual([]);
  console.log('PASS: in the default shell, understanding yourself reads in place, Cmd+click opens the full page in a new window, and a refresh that removes what is being read returns focus to its chapter.');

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
