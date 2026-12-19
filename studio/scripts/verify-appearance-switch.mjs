// 换外观的走查：在真实运行的应用里从「偏好设置 → 外观」来回换，每换一次人还停在这一页，别的窗口跟着换。
// 先 pnpm build 和 pnpm desktop:native。两段：
//   浏览器（隔离的本地服务、匿名演示库的副本）：主窗口里的来回、第二个页签跟着换、直接打开偏好设置页时的来回、英文。
//   桌面应用（Electron，隔离的数据目录，不碰真实资料）：设置窗口里换、主窗口跟着换、程序坞图标跟着换；
//   手记主窗口里盖在书上的活页纸上换到默认外观，会打开停在「外观」的设置窗口；换完重开还在。
// 用法：node scripts/verify-appearance-switch.mjs [--skip-browser|--skip-desktop]
import { _electron as electron, chromium, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const studio = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const captures = path.join(studio, '.impeccable/reviews/appearance/switch');
const copyable = source => !['.runtime', '__pycache__', '.DS_Store', 'node_modules', '.impeccable'].includes(path.basename(source));
const passed = [];
const record = message => { passed.push(message); console.log(`PASS: ${message}`); };

// 两种外壳下「外观」页签里选中的那张卡片。
const chosenCard = (page, name) => page.locator('[data-appearance-choices] [role="radio"][aria-checked="true"]').filter({ hasText: name });
const look = page => page.evaluate(() => document.documentElement.dataset.appearance);
// 等有限次播放的动画放完再截图，不然截在活页纸淡入的中途，整张纸看着发灰。
const settled = page => page.waitForFunction(() => !document.getAnimations().some(animation => animation.playState === 'running' && animation.effect?.getComputedTiming().iterations !== Infinity), null, { timeout: 5000 }).catch(() => undefined);
const shot = async (page, name) => { await settled(page); await page.screenshot({ path: path.join(captures, name) }); };
const onboarding = () => {
  localStorage.setItem('the-way-here.model-onboarding.dismissed', 'true');
  localStorage.setItem('the-way-here.model-onboarding.confirmed', 'true');
};

async function workspace(name) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), `twh-appearance-${name}-`)));
  await cp(path.join(studio, '../vault/demo'), path.join(root, 'vault/demo'), { recursive: true, preserveTimestamps: true, filter: copyable });
  await cp(path.join(studio, '../knowledge-engine'), path.join(root, 'knowledge-engine'), { recursive: true, preserveTimestamps: true, filter: copyable });
  await writeFile(path.join(root, 'AGENTS.md'), 'Anonymous appearance verification.');
  await writeFile(path.join(root, 'the-way-here.config.yaml'), `version: 3
defaultKnowledgeBase: demo
paths:
  skills: knowledge-engine/skills
  tools: knowledge-engine/tools
  agentInstructions: AGENTS.md
knowledgeBases:
  demo:
    name: 匿名外观验收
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
  return root;
}

async function inBrowser() {
  const root = await workspace('web');
  const env = { ...process.env, THE_WAY_HERE_VAULT: root, THE_WAY_HERE_KNOWLEDGE_BASE: 'demo', THE_WAY_HERE_PORT: '0', THE_WAY_HERE_WEB_ROOT: path.join(studio, 'apps/web/dist'), TWH_APP_CACHE_ROOT: path.join(root, 'cache'), TWH_TEST_STATE_ROOT: path.join(root, 'state'), TWH_CODEX_COMMAND: path.join(root, 'no-codex') };
  delete env.THE_WAY_HERE_DEV; delete env.THE_WAY_HERE_DESKTOP_TOKEN;
  const server = spawn(process.execPath, [path.join(studio, 'apps/server/dist/index.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  process.on('exit', () => { if (server.exitCode === null && server.signalCode === null) server.kill('SIGKILL'); });
  let log = '';
  server.stderr.on('data', data => { log += data; });
  const origin = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server did not become ready: ${log}`)), 45000);
    server.once('error', error => { clearTimeout(timer); reject(error); });
    server.once('exit', () => { clearTimeout(timer); reject(new Error(`server exited: ${log}`)); });
    server.stdout.on('data', data => { log += data; const ready = log.match(/TWH_READY (http:\/\/127\.0\.0\.1:\d+)/); if (ready) { clearTimeout(timer); resolve(ready[1]); } });
  }).catch(async error => { if (server.exitCode === null && server.signalCode === null) server.kill('SIGKILL'); await rm(root, { recursive: true, force: true }); throw error; });
  const stop = async () => {
    if (server.exitCode === null && server.signalCode === null) { const exited = once(server, 'exit'); const timer = setTimeout(() => server.kill('SIGKILL'), 5000); server.kill('SIGTERM'); try { await exited; } finally { clearTimeout(timer); } }
    await rm(root, { recursive: true, force: true });
  };
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await context.addInitScript(onboarding);
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    // 从生活记录页点侧栏的「偏好设置」进来：这条历史上记着从哪一页来。
    await page.goto(`${origin}/sources`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.desktop-sidebar')).toBeVisible();
    expect(await look(page)).toBe('default');
    await page.getByRole('button', { name: '偏好设置', exact: true }).click();
    await expect(page).toHaveURL(/\/preferences$/);
    await page.getByRole('tab', { name: '外观', exact: true }).click();
    await expect(page).toHaveURL(/\/preferences\?tab=appearance$/);
    await expect(chosenCard(page, '默认')).toBeVisible();
    // 第二个页签是另一个窗口：它自己不动，跟着换。
    const other = await context.newPage();
    await other.goto(`${origin}/`, { waitUntil: 'domcontentloaded' });
    await expect(other.locator('.desktop-sidebar')).toBeVisible();

    await page.getByRole('radio', { name: /旅人手记/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-appearance', 'book');
    await expect(page.locator('.book-viewport')).toBeVisible();
    await expect(page.locator('.sps-sheet')).toBeVisible();
    await expect(page.locator('.book-plain')).toHaveCount(0);
    await expect(page.locator('.sps-sheet .stab.on')).toHaveText('外观');
    await expect(page).toHaveURL(/\/sources$/);
    await expect(chosenCard(page, '旅人手记')).toBeFocused();
    await expect(other.locator('.book-viewport')).toBeVisible();
    await shot(page, 'browser-book-sheet.png');
    record('browser: switching to the notebook on the Preferences page brings the book back on the page we came from, the loose-leaf sheet open on Appearance, focus on the chosen card; a second tab follows');

    await page.getByRole('radio', { name: /默认/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-appearance', 'default');
    await expect(page.locator('.desktop-preferences')).toBeVisible();
    await expect(page.getByRole('tab', { name: '外观', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/\/preferences\?tab=appearance$/);
    await expect(chosenCard(page, '默认')).toBeFocused();
    await expect(other.locator('.desktop-sidebar')).toBeVisible();
    await shot(page, 'browser-default-page.png');
    record('browser: switching back on the sheet opens Preferences on Appearance in the default look; the second tab follows');

    await page.getByRole('radio', { name: /旅人手记/ }).click();
    await expect(page.locator('.sps-sheet .stab.on')).toHaveText('外观');
    await expect(page).toHaveURL(/\/sources$/);
    await page.locator('.sps-close').click();
    await expect(page.locator('.sps-sheet')).toHaveCount(0);
    await expect(page.locator('.book-viewport')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('desktop.appearance'))).toBe('book');
    record('browser: the round trip works both ways; closing the sheet leaves the notebook on the same page, the look saved');

    // 直接打开偏好设置页（没有「从哪一页来」）：换了手记是单独的一页，纸右上角有回手记的路。
    await page.goto(`${origin}/preferences?tab=appearance`, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => localStorage.setItem('desktop.appearance', 'default'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(chosenCard(page, '默认')).toBeVisible();
    await page.getByRole('radio', { name: /旅人手记/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-appearance', 'book');
    await expect(page.locator('.book-plain')).toBeVisible();
    await expect(page.locator('.sps-sheet .stab.on')).toHaveText('外观');
    await expect(page).toHaveURL(/\/preferences\?tab=appearance$/);
    // 这一页占满整页，纸外面点一下就回手记（标题栏那个按钮在纸的遮罩下面，浏览器里点不到）。
    await page.locator('.sbd.show').click({ position: { x: 8, y: 8 } });
    await expect(page.locator('.book-viewport')).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
    record('browser: a Preferences page opened directly stays a page of its own under the notebook; clicking beside the sheet returns to the notebook');

    await page.goto(`${origin}/preferences?tab=appearance`, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => localStorage.setItem('desktop.locale', 'en'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(chosenCard(page, 'Notebook')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Appearance', exact: true })).toHaveAttribute('aria-selected', 'true');
    await shot(page, 'browser-book-en.png');
    await page.getByRole('radio', { name: /Default/ }).click();
    await expect(chosenCard(page, 'Default')).toBeVisible();
    await expect(page.locator('.desktop-preferences')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Appearance', exact: true })).toHaveAttribute('aria-selected', 'true');
    await shot(page, 'browser-default-en.png');
    record('browser: in English both looks are named and the Appearance tab stays selected across a switch');
    expect(errors).toEqual([]);
  } finally {
    await browser?.close().catch(() => {});
    await stop();
  }
}

async function inDesktop() {
  const root = await workspace('desktop');
  const profile = path.join(root, 'profile');
  const env = { ...process.env, THE_WAY_HERE_VAULT: root, THE_WAY_HERE_KNOWLEDGE_BASE: 'demo', TWH_APP_CACHE_ROOT: path.join(root, 'cache'), TWH_TEST_STATE_ROOT: path.join(root, 'state'), TWH_CODEX_COMMAND: path.join(root, 'no-codex') };
  delete env.ELECTRON_RUN_AS_NODE; delete env.THE_WAY_HERE_DEV; delete env.THE_WAY_HERE_DESKTOP_TOKEN;
  const launch = () => electron.launch({ args: [path.join(studio, 'apps/desktop'), '--diagnostics', `--user-data-dir=${profile}`], env, timeout: 60000 });
  // 程序坞每次被设了哪一枚图标。
  const watchDock = app => app.evaluate(({ app, nativeImage }) => {
    globalThis.__dock = [];
    const icons = Object.fromEntries(['app-icon.png', 'app-icon-book.png'].map(file => [file, nativeImage.createFromPath(`${app.getAppPath()}/dist/${file}`).toPNG().toString('base64')]));
    globalThis.__dockName = png => Object.entries(icons).find(([, icon]) => icon === png)?.[0] ?? 'unknown';
    const set = app.dock.setIcon.bind(app.dock);
    app.dock.setIcon = image => { globalThis.__dock.push(globalThis.__dockName(image.toPNG().toString('base64'))); return set(image); };
  });
  const dock = app => app.evaluate(() => globalThis.__dock);
  const settingsWindow = async (app, action) => {
    const opened = app.waitForEvent('window');
    await action();
    const page = await opened;
    page.setDefaultTimeout(15000);
    await page.waitForLoadState('domcontentloaded');
    return page;
  };
  let app;
  const close = async () => {
    const pids = app ? await app.evaluate(({ app }) => app.getAppMetrics().map(item => item.pid)).catch(() => []) : [];
    await app?.close().catch(() => {});
    const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const deadline = Date.now() + 5000;
    while (pids.some(alive) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
    return pids.filter(alive);
  };
  let failure;
  try {
    app = await launch();
    let main = await app.firstWindow();
    main.setDefaultTimeout(20000);
    await main.waitForURL('https://workspace-*.localhost/**');
    await main.waitForFunction(() => document.querySelector('.desktop-sidebar, .book-viewport'));
    expect(await app.evaluate(({ app }) => app.getPath('sessionData'))).toBe(profile);
    expect(await look(main)).toBe('default');
    await main.evaluate(() => window.desktop.writePreference('the-way-here.model-onboarding.dismissed', 'true'));
    await main.reload();
    await expect(main.locator('.desktop-sidebar')).toBeVisible();
    await watchDock(app);

    // 默认外观：偏好设置是单独的窗口，在里面换。
    let settings = await settingsWindow(app, () => main.evaluate(() => window.desktop.openWindow('/preferences', 'settings')));
    await expect(settings.locator('.desktop-preferences')).toBeVisible();
    await settings.getByRole('tab', { name: '外观', exact: true }).click();
    await expect(settings).toHaveURL(/tab=appearance/);
    await settings.getByRole('radio', { name: /旅人手记/ }).click();
    await expect(settings.locator('html')).toHaveAttribute('data-appearance', 'book');
    await expect(settings.locator('.book-plain')).toBeVisible();
    await expect(settings.locator('.sps-sheet .stab.on')).toHaveText('外观');
    await expect(chosenCard(settings, '旅人手记')).toBeFocused();
    await expect(main.locator('.book-viewport')).toBeVisible();
    expect((await dock(app)).at(-1)).toBe('app-icon-book.png');
    await shot(settings, 'desktop-book-settings.png');
    await shot(main, 'desktop-book-main.png');
    record('desktop: switching in the settings window keeps that window on Appearance as a notebook page; the main window becomes the notebook; the Dock icon is the notebook icon');

    await settings.getByRole('radio', { name: /默认/ }).click();
    await expect(settings.locator('html')).toHaveAttribute('data-appearance', 'default');
    await expect(settings.getByRole('tab', { name: '外观', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(chosenCard(settings, '默认')).toBeFocused();
    await expect(main.locator('.desktop-sidebar')).toBeVisible();
    expect((await dock(app)).at(-1)).toBe('app-icon.png');
    await shot(settings, 'desktop-default-settings.png');
    record('desktop: switching back keeps the settings window on Appearance in the default look; the main window and the Dock icon follow');

    // 手记主窗口里盖在书上的活页纸上换到默认外观：主窗口留在原来那一页，另开一个停在「外观」的设置窗口。
    await settings.getByRole('radio', { name: /旅人手记/ }).click();
    await expect(main.locator('.book-viewport')).toBeVisible();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.kind === 'settings')?.close());
    await expect(main.locator('.ltabs .gear')).toBeVisible();
    await main.evaluate(() => document.querySelector('.ltabs .gear').click());
    await expect(main.locator('.sps-sheet')).toBeVisible();
    await main.getByRole('tab', { name: '外观', exact: true }).click();
    await shot(main, 'desktop-book-sheet.png');
    settings = await settingsWindow(app, () => main.getByRole('radio', { name: /默认/ }).click());
    await settings.waitForLoadState('domcontentloaded');
    await expect(main.locator('.desktop-sidebar')).toBeVisible();
    await expect(main.locator('.sps-sheet')).toHaveCount(0);
    await expect(main).toHaveURL(url => new URL(url).pathname === '/');
    await expect(settings.locator('.desktop-preferences')).toBeVisible();
    await expect(settings.getByRole('tab', { name: '外观', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(settings).toHaveURL(/\/preferences\?tab=appearance$/);
    expect((await dock(app)).at(-1)).toBe('app-icon.png');
    record('desktop: switching on the sheet over the book leaves the main window on its page in the default look and opens the settings window on Appearance');

    // 换到手记后重开应用，还停在手记。
    await settings.getByRole('radio', { name: /旅人手记/ }).click();
    await expect(main.locator('.book-viewport')).toBeVisible();
    const leftover = await close();
    expect(leftover).toEqual([]);
    app = await launch();
    main = await app.firstWindow();
    main.setDefaultTimeout(20000);
    await main.waitForURL('https://workspace-*.localhost/**');
    await expect(main.locator('.book-viewport')).toBeVisible();
    record('desktop: the chosen look is still there after quitting and opening the app again');
  } catch (error) {
    failure = error;
  }
  // 收尾不放在 finally 里往外抛：那样走查本身的失败会被收尾的异常盖掉，两件事都要报出来。
  const leftover = await close();
  await rm(root, { recursive: true, force: true });
  if (leftover.length) {
    const message = `processes still running: ${leftover.join(', ')}`;
    if (failure) console.error(message); else throw new Error(message);
  }
  if (failure) throw failure;
}

await mkdir(captures, { recursive: true });
try {
  if (!args.includes('--skip-browser')) await inBrowser();
  if (!args.includes('--skip-desktop')) await inDesktop();
  console.log(`Appearance switching verified: ${passed.length} checks. Screenshots in ${path.relative(studio, captures)}. No AI service was configured or contacted.`);
} catch (error) {
  console.error(error.message.split('\n').slice(0, 12).join('\n'));
  process.exitCode = 1;
}
