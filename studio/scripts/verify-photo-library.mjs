import { _electron as electron, expect } from '@playwright/test';
import { writeBookAppearance } from './book-session.mjs';
import { cp, mkdir, mkdtemp, writeFile, readFile, rm, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PhotoLibrary } from '../apps/desktop/src/photo-library.mjs';

const studio = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'twh-photo-library-check-')));
const captures = path.join(studio, '.impeccable/reviews/photo-library');
let application;
try {
  // Protocol smoke check only: never requests authorization or reads real photos.
  const native = new PhotoLibrary(path.join(studio, 'apps/desktop/dist/photo-library'));
  let nativeChild;
  try {
    const statusPromise = native.status(); nativeChild = native.child;
    expect(['notDetermined', 'authorized', 'denied', 'restricted']).toContain(await statusPromise);
  } finally {
    const exited = nativeChild && new Promise(resolve => nativeChild.once('exit', resolve));
    native.close(); if (exited) await exited;
  }
  await mkdir(captures, { recursive: true });
  await cp(path.join(studio, '../vault/demo'), path.join(root, 'vault/demo'), { recursive: true });
  await cp(path.join(studio, '../knowledge-engine'), path.join(root, 'knowledge-engine'), { recursive: true });
  await writeFile(path.join(root, 'AGENTS.md'), 'Anonymous photo UI verification workspace.');
  await writeFile(path.join(root, 'the-way-here.config.yaml'), 'version: 3\ndefaultKnowledgeBase: demo\npaths:\n  skills: knowledge-engine/skills\n  tools: knowledge-engine/tools\n  agentInstructions: AGENTS.md\nknowledgeBases:\n  demo:\n    name: 匿名演示\n    paths:\n      wiki: vault/demo/wiki\n      sources: vault/demo/sources\nagents:\n  runtimes:\n    codex:\n      enabled: false\n    pi:\n      enabled: false\nvalidation:\n  commands: []\n');
  await mkdir(path.join(root, 'vault/other/wiki'), { recursive: true });
  await mkdir(path.join(root, 'vault/other/sources'), { recursive: true });
  const configPath = path.join(root, 'the-way-here.config.yaml');
  await writeFile(configPath, (await readFile(configPath, 'utf8')).replace('agents:\n', '  other:\n    name: 匿名第二空间\n    paths:\n      wiki: vault/other/wiki\n      sources: vault/other/sources\nagents:\n'));
  const fixture = 'data:image/jpeg;base64,' + (await readFile(path.join(root, 'vault/demo/sources/.photo-memories/demo-hangzhou-photo-2022/photo-1.jpg'))).toString('base64');
  await writeBookAppearance(path.join(root, 'electron'));
  application = await electron.launch({ args: [path.join(studio, 'apps/desktop'), '--diagnostics', `--user-data-dir=${path.join(root, 'electron')}`], env: { ...process.env, THE_WAY_HERE_VAULT: root, THE_WAY_HERE_KNOWLEDGE_BASE: 'demo' }, timeout: 60_000 });
  const page = await application.firstWindow({ timeout: 60_000 });
  await page.waitForLoadState('domcontentloaded');
  await page.addInitScript(() => localStorage.setItem('the-way-here.model-onboarding.confirmed', 'true'));
  await page.reload();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await application.evaluate(({ ipcMain }, fixture) => {
    const state = { status: 'notDetermined', requests: [], cloud: [], closes: 0, scenario: 'results' };
    globalThis.photoTest = state;
    const handle = (name, fn) => { ipcMain.removeHandler(name); ipcMain.handle(name, fn); };
    handle('desktop:photos-status', () => state.status);
    handle('desktop:photos-filters', () => ({ supportsAddedDate: true, albums: [{ id: 'anonymous-album', title: '匿名旅行相册' }] }));
    handle('desktop:photos-authorize', () => state.status = 'authorized');
    handle('desktop:photos-close', () => { state.closes += 1; });
    handle('desktop:photos-settings', () => {});
    handle('desktop:photos-cancel', () => {});
    handle('desktop:photos-retain', (_event, input) => { state.retained = input; });
    handle('desktop:photos-export', (_event, input) => ({ dataUrl: fixture, cloudOnly: false, assetId: input.assetId }));
    handle('desktop:photos-search', (_event, input) => {
      state.requests.push(input);
      if (state.scenario === 'error') throw new Error('匿名测试：照片库暂时不可用，请重试');
      if (state.scenario === 'slow') return new Promise(resolve => { state.finishSearch = resolve; });
      const photos = state.scenario === 'empty' ? [] : [{ id: input.cursor ? 'next' : 'demo-photo', name: '匿名演示照片.jpg', createdAt: '2024-05-01T04:00:00.000Z', hasLocation: true, width: 1200, height: 800 }, ...(!input.cursor ? [{ id: 'cloud-photo', name: '匿名云端照片.heic', createdAt: '2024-05-02T04:00:00.000Z', hasLocation: false, width: 1200, height: 800 }] : [])];
      return { photos, summary: '匿名界面验证 · 2024年5月', ...(!input.cursor && photos.length ? { nextCursor: '00000000-0000-4000-8000-000000000000' } : {}), ...(Boolean(input.place) ? { place: { name: '浙江省 · 杭州市 · 富阳区', latitude: 30.05, longitude: 119.95, radiusKm: input.radiusKm } } : {}) };
    });
    handle('desktop:photos-image', (_event, input) => {
      state.cloud.push(input);
      return input.assetId === 'cloud-photo' && !input.network ? { cloudOnly: true } : { dataUrl: fixture, cloudOnly: false };
    });
  }, fixture);
  // 照片库的入口在「此刻」：点「找照片」打开随手记的小窗口，搜索就在那一扇窗口里。
  const captureWindow = () => application.windows().find(window => /\/capture/.test(window.url()));
  const openPhotos = async () => {
    await page.locator('#main-navigation [data-tab="now"]').click();
    await expect(page.locator('.book-stage')).toHaveAttribute('data-book-page', 'now');
    const existing = captureWindow();
    const opened = existing ? null : application.waitForEvent('window');
    await page.getByRole('button', { name: '找照片', exact: true }).click();
    const window = existing ?? await opened;
    window.setDefaultTimeout(10000);
    await expect(window.getByRole('tab', { name: '找照片', exact: true })).toBeVisible();
    return window;
  };
  await page.locator('.cover').click();
  await expect(page.locator('.book-stage')).toHaveAttribute('data-book-closed', 'false');
  let capture = await openPhotos();
  capture.on('pageerror', error => errors.push(error.message));
  let card = capture.locator('.photo-library-search');
  let tab = name => capture.getByRole('tab', { name, exact: true });
  await expect(tab('找照片')).toHaveAttribute('aria-selected', 'true');
  await expect(card.getByRole('button', { name: '允许访问照片库' })).toBeVisible();
  expect(await application.evaluate(() => globalThis.photoTest.requests.length)).toBe(0);
  await card.screenshot({ path: path.join(captures, 'permission.png') });
  await card.getByRole('button', { name: '允许访问照片库' }).click();
  await expect(card).toContainText('从一张照片想起');
  // 相册、照片类型、收藏和日期依据收在「更多筛选」里。
  await card.getByRole('button', { name: /更多筛选/ }).click();
  await expect(card.getByRole('combobox', { name: '相册', exact: true })).toBeEnabled();
  await card.getByLabel('时间（可选）', { exact: true }).fill('2024年5月');
  await card.getByRole('combobox', { name: '时间依据', exact: true }).selectOption('added');
  await card.getByRole('combobox', { name: '相册', exact: true }).selectOption('anonymous-album');
  await card.getByRole('combobox', { name: '照片类型', exact: true }).selectOption('live');
  await card.getByLabel('仅看收藏').check();
  await card.getByRole('button', { name: '搜索照片' }).click();
  await expect(card.locator('.photo-library-grid img')).toHaveCount(1);
  await expect(card).toContainText('照片在 iCloud');
  await card.screenshot({ path: path.join(captures, 'cloud.png') });
  expect(await application.evaluate(() => globalThis.photoTest.cloud.some(input => input.network))).toBe(false);
  await card.getByRole('button', { name: '下载预览' }).click();
  await expect(card.locator('.photo-library-grid img')).toHaveCount(2);
  await card.getByLabel('仅看收藏').uncheck();
  await card.getByRole('button', { name: '显示更多照片' }).click();
  const inputs = await application.evaluate(() => globalThis.photoTest.requests);
  expect(inputs[0]).toMatchObject({ dateBasis: 'added', albumId: 'anonymous-album', photoType: 'live', favoritesOnly: true });
  expect(inputs[1]).toMatchObject({ dateBasis: 'added', albumId: 'anonymous-album', photoType: 'live', favoritesOnly: true, cursor: '00000000-0000-4000-8000-000000000000' });
  await expect(card.locator('.photo-library-grid img')).toHaveCount(3);
  await card.getByRole('button', { name: /放大照片/ }).first().click();
  const preview = capture.locator('.photo-library-preview-dialog');
  await expect(preview).toBeVisible();
  await preview.locator('img').first().waitFor({ state: 'visible' });
  await card.screenshot({ path: path.join(captures, 'preview.png') });
  await capture.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  await card.screenshot({ path: path.join(captures, 'results.png') });
  // 窄窗口里搜索不出横向滚动条。
  expect(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await card.getByRole('button', { name: '清除筛选' }).first().click();
  await expect(card.getByLabel('时间（可选）', { exact: true })).toHaveValue('');
  await expect(card.getByRole('combobox', { name: '相册', exact: true })).toHaveValue('');
  await expect(card.getByRole('combobox', { name: '照片类型', exact: true })).toHaveValue('all');
  await expect(card.getByRole('combobox', { name: '时间依据', exact: true })).toHaveValue('taken');
  await card.getByLabel('时间（可选）', { exact: true }).fill('去年');
  await card.getByLabel('拍摄地点（可选）', { exact: true }).fill('杭州富阳');
  await card.getByRole('group', { name: '地点附近范围', exact: true }).getByRole('button', { name: '5', exact: true }).click();
  await card.getByRole('button', { name: '搜索照片' }).click();
  await expect(card).toContainText('附近 5 公里');
  await expect(card).toContainText('浙江省 · 杭州市 · 富阳区');
  await card.screenshot({ path: path.join(captures, 'place.png') });
  await application.evaluate(() => globalThis.photoTest.scenario = 'empty');
  await card.getByRole('button', { name: '搜索照片' }).click();
  await expect(card).toContainText('没有找到符合条件的照片');
  await application.evaluate(() => globalThis.photoTest.scenario = 'error');
  await card.getByRole('button', { name: '搜索照片' }).first().click();
  await expect(card.getByRole('alert')).toContainText('照片库暂时不可用');
  await application.evaluate(() => globalThis.photoTest.scenario = 'slow');
  await card.getByRole('button', { name: '搜索照片' }).first().click();
  await card.getByRole('button', { name: '取消查找' }).click();
  await application.evaluate(() => globalThis.photoTest.finishSearch({ photos: [{ id: 'late', name: '不应出现.jpg' }], summary: 'late' }));
  await expect(card).not.toContainText('不应出现');
  await application.evaluate(() => globalThis.photoTest.status = 'denied');
  await capture.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(card.getByRole('button', { name: '打开系统设置' })).toBeVisible();
  await expect(card.locator('img')).toHaveCount(0);
  await card.screenshot({ path: path.join(captures, 'denied.png') });
  await application.evaluate(() => { globalThis.photoTest.status = 'authorized'; globalThis.photoTest.scenario = 'results'; });
  await capture.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(card.getByRole('button', { name: '打开系统设置' })).toHaveCount(0);
  // 切到「说或写」，照片那一栏藏起来；切回来接着用。
  await tab('说或写').click();
  await expect(card).toBeHidden();
  await tab('找照片').click();
  await expect(card.getByRole('button', { name: '搜索照片' })).toBeVisible();
  await card.getByRole('button', { name: '搜索照片' }).click();
  await expect(card.locator('.photo-library-grid img')).toHaveCount(1);
  // 合上这扇窗口，再从书里打开一扇新的：是一张白纸，搜得出来。
  const closed = capture.waitForEvent('close').catch(() => undefined);
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => /\/capture/.test(win.webContents.getURL())).close());
  await closed;
  capture = await openPhotos();
  capture.on('pageerror', error => errors.push(error.message));
  card = capture.locator('.photo-library-search');
  tab = name => capture.getByRole('tab', { name, exact: true });
  // 换一个知识库：这一扇窗口里搜到的照片不跟过去。
  await page.locator('.ltabs .gear').click();
  await page.locator('.sbd.show [aria-labelledby="notebooks-heading"] .srow').filter({ hasText: '匿名第二空间' }).getByRole('button', { name: '打开', exact: true }).click();
  await expect(card.locator('img')).toHaveCount(0);
  await expect(card.getByRole('button', { name: '搜索照片' })).toBeVisible();
  expect(errors).toEqual([]);

  console.log('Photo library UI verification passed: authorization, previews, cloud opt-in, pagination with frozen combined filters, reset, native album/type/favorites/date selection, place radius, empty/error, cancellation, revocation, tab switching, a reopened window and knowledge-base isolation, all through the capture window opened from the book.');
} finally {
  if (application) {
    const child = application.process();
    await application.close();
    if (child.exitCode === null && child.signalCode === null) throw new Error('Verification application did not exit');
  }
  await rm(root, { recursive: true, force: true });
}
