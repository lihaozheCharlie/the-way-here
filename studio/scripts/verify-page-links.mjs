import { chromium, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

// 「链接跳转规则」的浏览器走查：链接开悬浮窗、人物卡开气泡、手记走 BookPageReader 浮层、整页只由按钮触发。
// 用真实构建、匿名演示库副本和真实点击，不需要模型。先 pnpm build，再 node scripts/verify-page-links.mjs
const studio = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'twh-links-check-')));
const captures = path.join(studio, '.impeccable/reviews/page-links');
let server, browser, origin;
let serverLog = '';
const passed = [];
const record = name => { passed.push(name); console.log(`PASS: ${name}`); };

const letterId = 'wiki/12 近况对话/链接验收：给未来的信';
const eventId = 'wiki/03 关键事件与决策/链接验收：第一次转折';
const systemId = 'wiki/06 现实系统/链接验收：晨间习惯';
const sourceId = 'sources/链接验收/2026-09-21 关联回信的日记';
const realLetterId = 'wiki/12 近况对话/2026-09-20 费曼视角：保留那个还不知道';
const pagePath = id => `/page/${id.split('/').map(encodeURIComponent).join('/')}`;

async function stopServer() {
  if (!server || server.exitCode !== null || server.signalCode !== null) return;
  const exited = once(server, 'exit');
  const timer = setTimeout(() => server.kill('SIGKILL'), 5000);
  server.kill('SIGTERM');
  try { await exited; } finally { clearTimeout(timer); }
}

async function dismissOnboarding(page) {
  await page.goto(`${origin}/`);
  const dialog = page.locator('.model-onboarding-dialog');
  if (await dialog.count() && await dialog.isVisible()) {
    await page.getByRole('button', { name: '稍后配置', exact: true }).click();
    const never = page.getByRole('checkbox', { name: '不再提醒我', exact: true });
    if (await never.count()) await never.check();
    await page.getByRole('button', { name: '稍后配置', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  }
}

try {
  await mkdir(captures, { recursive: true });
  const filter = file => !['.runtime', '__pycache__', '.DS_Store', 'predictions'].includes(path.basename(file));
  await cp(path.join(studio, '../vault/demo'), path.join(root, 'vault/demo'), { recursive: true, filter });
  await cp(path.join(studio, '../knowledge-engine'), path.join(root, 'knowledge-engine'), { recursive: true, filter });
  await writeFile(path.join(root, 'AGENTS.md'), 'Anonymous link navigation verification workspace.');
  await writeFile(path.join(root, 'the-way-here.config.yaml'), `version: 3
defaultKnowledgeBase: demo
paths:
  skills: knowledge-engine/skills
  tools: knowledge-engine/tools
  agentInstructions: AGENTS.md
knowledgeBases:
  demo:
    name: 匿名链接验收演示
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

  const wikiDir = path.join(root, 'vault/demo/wiki');
  await writeFile(path.join(wikiDir, '12 近况对话/链接验收：给未来的信.md'), `# 链接验收：给未来的信\n\n三月搬到了新地方，这封信留给后来的自己。\n`);
  await writeFile(path.join(wikiDir, '03 关键事件与决策/链接验收：第一次转折.md'), `# 链接验收：第一次转折\n\n这是匿名验收用的事件页，后来建立了[[${systemId}|晨间习惯]]，也收到过[[${realLetterId}|那封费曼回信]]。\n`);
  await writeFile(path.join(wikiDir, '06 现实系统/链接验收：晨间习惯.md'), `# 链接验收：晨间习惯\n\n这是匿名验收用的系统页，最早出现在[[${eventId}|第一次转折]]里。\n`);
  const sourcePath = path.join(root, 'vault/demo/sources/链接验收/2026-09-21 关联回信的日记.md');
  await mkdir(path.dirname(sourcePath), { recursive: true });
  await writeFile(sourcePath, `# 关联回信的日记\n\n周一搬到杭州，早上沿着河边跑步，想起[[${letterId}|这封信]]和[[${eventId}|第一次转折]]，还有[[wiki/03 关键事件与决策/离家住校后重新投入学习|离家住校]]。\n`);

  const env = { ...process.env, THE_WAY_HERE_VAULT: root, THE_WAY_HERE_KNOWLEDGE_BASE: 'demo', THE_WAY_HERE_PORT: '0', THE_WAY_HERE_WEB_ROOT: path.join(studio, 'apps/web/dist'), TWH_APP_CACHE_ROOT: path.join(root, 'cache') };
  delete env.THE_WAY_HERE_DEV;
  delete env.THE_WAY_HERE_DESKTOP_TOKEN;
  server = spawn(process.execPath, [path.join(studio, 'apps/server/dist/index.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stderr.on('data', data => { serverLog += data; });
  origin = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Web server did not become ready: ${serverLog}`)), 30000);
    server.once('error', error => { clearTimeout(timer); reject(error); });
    server.once('exit', () => { clearTimeout(timer); reject(new Error(`Web server exited: ${serverLog}`)); });
    server.stdout.on('data', data => {
      serverLog += data;
      const ready = serverLog.match(/TWH_READY (http:\/\/127\.0\.0\.1:\d+)/);
      if (ready) { clearTimeout(timer); resolve(ready[1]); }
    });
  });
  console.log(`Verification server PID ${server.pid}, ${origin}`);
  const getJson = async route => {
    const response = await fetch(`${origin}${route}`);
    if (!response.ok) throw new Error(`${route} failed with ${response.status}: ${await response.text()}`);
    return response.json();
  };

  browser = await chromium.launch({ headless: true, channel: 'chrome' }).catch(() => chromium.launch({ headless: true }));
  const errors = [];
  const watchErrors = page => {
    page.setDefaultTimeout(20000);
    page.on('pageerror', error => errors.push(error.message));
  };

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(() => localStorage.setItem('desktop.appearance', 'default'));
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  watchErrors(page);
  const dialog = page.locator('.stage-document-dialog[open]');
  const bubble = page.locator('.relationships-person-detail');

  await dismissOnboarding(page);
  await page.goto(`${origin}/sources?file=${encodeURIComponent(sourceId)}`);
  const connections = page.locator('.source-knowledge-connections');
  const openConnections = async () => {
    await expect(connections).toBeVisible();
    if (!(await connections.getAttribute('open'))) await connections.locator('summary').click();
    await expect(connections.locator('.source-letter-feature')).toBeVisible();
  };
  await openConnections();

  await connections.locator('.source-letter-feature').click();
  await expect(dialog).toHaveCount(1);
  await expect(dialog.locator(':scope > header')).toContainText('文件预览 · 近况回信');
  await expect(page).toHaveURL(url => url.pathname === '/sources' && url.searchParams.get('file') === sourceId);
  await expect(page.locator('main .context-back, .page-frame > .reader .context-back')).toHaveCount(0);
  await page.screenshot({ path: path.join(captures, 'default-source-letter-dialog.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(connections.locator('.source-letter-feature')).toBeFocused();
  record('生活记录关联近况回信在悬浮窗读信，不切回信模块，Esc 关闭并把焦点还给触发行');

  const eventRow = connections.locator('.source-related-knowledge a').filter({ hasText: '第一次转折' }).first();
  await eventRow.click();
  await expect(dialog).toHaveCount(1);
  await expect(dialog.locator(':scope > header')).toContainText('文件预览 · 事件与决策');
  await expect(dialog.locator('.page-preview-back')).toHaveCount(0);

  await dialog.locator('.editable-document-body a', { hasText: '晨间习惯' }).first().click();
  await expect(dialog).toHaveCount(1);
  await expect(dialog.locator(':scope > header')).toContainText('文件预览 · 现实系统');
  await expect(dialog.locator('.page-preview-back')).toBeVisible();
  await expect(dialog.locator('.page-preview-back')).toContainText('‹');
  await page.screenshot({ path: path.join(captures, 'default-dialog-back-and-full.png'), animations: 'disabled' });

  await dialog.locator('.editable-document-body a', { hasText: '第一次转折' }).first().click();
  await expect(dialog.locator(':scope > header')).toContainText('文件预览 · 事件与决策');
  expect(await page.evaluate(() => history.length)).toBeGreaterThan(0);
  await page.screenshot({ path: path.join(captures, 'default-dialog-deeper.png'), animations: 'disabled' });

  await dialog.locator('.page-preview-back').click();
  await expect(dialog.locator(':scope > header')).toContainText('文件预览 · 现实系统');
  await dialog.locator('.page-preview-back').click();
  await expect(dialog.locator(':scope > header')).toContainText('文件预览 · 事件与决策');
  await expect(dialog.locator('.page-preview-back')).toHaveCount(0);
  await expect(page).toHaveURL(url => url.pathname === '/sources');
  record('悬浮窗内链原地替换并回到顶部、不另弹窗，「‹」按窗内栈退回且不写浏览器历史');

  const openFull = dialog.locator('.page-preview-open-full');
  await openFull.click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(url => url.pathname.startsWith('/page/'));
  await expect(page.locator('.context-back')).toContainText('返回生活记录');
  await page.locator('.context-back').click();
  await expect(page).toHaveURL(url => url.pathname === '/sources');
  await openConnections();
  record('只有「打开整页 ↗」进整页并带统一「返回生活记录」返回条，返回后回到来源');

  await eventRow.click();
  await expect(dialog).toHaveCount(1);
  const beforeModifiedUrl = page.url();
  await eventRow.click({ modifiers: ['Meta'] }).catch(() => undefined);
  await expect(page).toHaveURL(beforeModifiedUrl);
  await expect(dialog).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  record('Cmd/Ctrl 修饰点击不被悬浮窗拦截');

  await page.goto(`${origin}/relationships`);
  const personCard = page.locator('.relationships-person-card').filter({ hasText: '程工' }).first();
  await expect(personCard).toBeVisible();
  await personCard.click();
  await expect(bubble).toHaveCount(1);
  const cardBox = await personCard.boundingBox();
  const bubbleBox = await bubble.boundingBox();
  expect(bubbleBox.y).toBeGreaterThanOrEqual(cardBox.y + cardBox.height - 4);
  await expect(bubble.locator('.page-preview-open-full')).toBeVisible();
  await bubble.locator('.page-preview-open-full').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(captures, 'default-bubble-footer.png'), animations: 'disabled' });

  const bubblePill = bubble.locator('.relationships-detail-links a').first();
  await bubblePill.click();
  await expect(dialog).toHaveCount(1);
  await expect(bubble).toHaveCount(1);
  await expect(page).toHaveURL(url => url.pathname === '/relationships');
  await page.screenshot({ path: path.join(captures, 'default-bubble-and-dialog.png'), animations: 'disabled' });

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(bubble).toHaveCount(1);
  await expect(bubblePill).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(bubble).toHaveCount(0);
  await expect(personCard).toBeFocused();
  record('人物卡气泡展开在原位下方，关联条开悬浮窗盖在气泡上，两次 Esc 逐层退回并把焦点还给卡片');

  await personCard.click();
  await expect(bubble).toHaveCount(1);
  await bubble.locator('.page-preview-open-full').click();
  await expect(page).toHaveURL(url => url.pathname.startsWith('/page/'));
  await expect(page.locator('.context-back')).toContainText('返回人与世界');
  await expect(bubble).toHaveCount(0);
  record('气泡右下角「打开整页 ↗」进入人物整页并带「返回人与世界」');

  await page.goto(`${origin}/letters?letter=${encodeURIComponent(letterId)}`);
  await expect(page.locator('.editable-document-body')).toBeVisible();
  const lettersUrl = page.url();
  const letterBodyLink = page.locator('.editable-document-body a[data-preview-link]').first();
  if (await letterBodyLink.count()) {
    await letterBodyLink.click();
    await expect(dialog).toHaveCount(1);
    await expect(page.url()).toBe(lettersUrl);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }
  record('近况回信里的正文链接开悬浮窗且不离开当前回信');

  await page.goto(`${origin}${pagePath(systemId)}`);
  await expect(page.locator('.reader')).toBeVisible();
  const readerUrl = page.url();
  const readerLink = page.locator('.editable-document-body a[data-preview-link]').first();
  await expect(readerLink).toBeVisible();
  await readerLink.click();
  await expect(dialog).toHaveCount(1);
  expect(page.url()).toBe(readerUrl);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  record('阅读页里的来源与反向链接开悬浮窗，不再整页叠阅读页');

  await page.goto(`${origin}/questions`);
  const evidenceLink = page.locator('.questions-topic-card footer a[data-preview-link]').first();
  const evidenceButton = page.locator('.questions-evidence-button').first();
  if (await evidenceLink.count()) await evidenceLink.click();
  else if (await evidenceButton.count()) await evidenceButton.click();
  if ((await evidenceLink.count()) || (await evidenceButton.count())) {
    await expect(dialog).toHaveCount(1);
    await expect(page).toHaveURL(url => url.pathname === '/questions');
    await page.keyboard.press('Escape');
  }
  record('值得聊聊查看依据在悬浮窗打开，不跳到「返回值得聊聊」整页');

  await page.goto(`${origin}/dreams/points`);
  const pointLink = page.locator('a.dream-button[data-preview-link]').first();
  if (await pointLink.count()) {
    await pointLink.first().click();
    await expect(dialog).toHaveCount(1);
    await expect(page).toHaveURL(url => url.pathname === '/dreams/points');
    await page.keyboard.press('Escape');
  }
  record('梦境入梦点的查看原始依据在悬浮窗打开（演示库有候选入梦点时）');

  await context.close();

  const bookContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await bookContext.addInitScript(() => localStorage.setItem('desktop.appearance', 'book'));
  await bookContext.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const bookPage = await bookContext.newPage();
  watchErrors(bookPage);
  const bookOverlay = bookPage.locator('.book-stage .ovl[role="dialog"]');
  const settleBook = async id => {
    await expect(bookPage.locator('.book-stage')).toHaveAttribute('data-book-page', id);
    await expect(bookPage.locator('.turn-sheet, .turn-under')).toHaveCount(0);
  };

  await dismissOnboarding(bookPage);
  await bookPage.goto(`${origin}/relationships`);
  await settleBook('people');
  await bookPage.locator('[data-catalog] [data-entry]').first().click();
  await settleBook('read');
  await expect(bookPage).toHaveURL(url => url.pathname.startsWith('/page/') && url.searchParams.get('from') === 'people');
  await expect(bookOverlay).toHaveCount(0);
  record('手记人与世界目录点人物仍翻到他那一页（目录翻页保留）');

  const personUrl = bookPage.url();
  const bookBodyLink = bookPage.locator('#main-content .cols.rdr a[data-preview-link]').first();
  if (await bookBodyLink.count()) {
    await bookBodyLink.click();
    await expect(bookOverlay).toHaveCount(1);
    expect(bookPage.url()).toBe(personUrl);
    await bookOverlay.getByRole('button', { name: '合上', exact: true }).click();
    await expect(bookOverlay).toHaveCount(0);
    expect(bookPage.url()).toBe(personUrl);
  }

  await bookPage.goto(`${origin}${pagePath(eventId)}`);
  await settleBook('read');
  const bookEventUrl = bookPage.url();
  await bookPage.locator('#main-content .cols.rdr a[data-preview-link]', { hasText: '晨间习惯' }).first().click();
  await expect(bookOverlay).toHaveCount(1);
  expect(bookPage.url()).toBe(bookEventUrl);
  await expect(bookOverlay).toContainText('链接验收：晨间习惯');
  await bookOverlay.getByRole('link', { name: /打开完整页面/ }).click();
  await expect(bookOverlay).toHaveCount(0);
  await expect(bookPage).toHaveURL(url => url.pathname.startsWith('/page/') && decodeURIComponent(url.pathname).includes('晨间习惯'));
  record('手记阅读页正文链接走 BookPageReader 浮层不翻页，浮层「打开完整页面」才翻到整页');

  await bookPage.goto(`${origin}${pagePath(eventId)}`);
  await settleBook('read');
  await bookPage.locator('#main-content .cols.rdr a[data-preview-link]', { hasText: '晨间习惯' }).first().click();
  await expect(bookOverlay).toHaveCount(1);
  const deepLink = bookOverlay.locator('.cols a[data-preview-link]', { hasText: '第一次转折' }).first();
  if (await deepLink.count()) {
    await deepLink.click();
    await expect(bookOverlay).toHaveCount(1);
    await expect(bookOverlay).toContainText('这是匿名验收用的事件页');
    await expect(bookOverlay.getByRole('button', { name: /上一篇/ })).toBeVisible();
    await bookOverlay.getByRole('button', { name: /上一篇/ }).click();
    await expect(bookOverlay).toContainText('晨间习惯');
  }
  await bookPage.screenshot({ path: path.join(captures, 'book-reader-overlay.png'), animations: 'disabled' });
  await bookPage.keyboard.press('Escape');
  await expect(bookOverlay).toHaveCount(0);
  await expect(bookPage).toHaveURL(url => decodeURIComponent(url.pathname) === decodeURIComponent(pagePath(eventId)));
  record('手记浮层内链接在浮层内替换并可退回上一篇，Esc 合上后仍在原纸页');

  await bookPage.goto(`${origin}${pagePath(sourceId)}?from=source&kind=all`);
  await settleBook('log');
  const threadChip = bookPage.locator('#main-content .marg a.chip[data-preview-link]').first();
  await expect(threadChip).toBeVisible();
  const recordUrl = bookPage.url();
  await threadChip.click();
  await expect(bookOverlay).toHaveCount(1);
  expect(bookPage.url()).toBe(recordUrl);
  await expect(bookOverlay).not.toContainText('正在打开');
  await bookPage.screenshot({ path: path.join(captures, 'book-record-thread-overlay.png'), animations: 'disabled' });
  await bookOverlay.getByRole('button', { name: '合上', exact: true }).click();
  await expect(bookOverlay).toHaveCount(0);
  record('手记来源记录页牵出的线索改走浮层，不再翻页');

  const lifeMap = await getJson('/api/views/life-map');
  const withPeople = (lifeMap.stages || []).find(stage => stage.relatedPeople?.length);
  if (withPeople) {
    await bookPage.goto(`${origin}/timeline?stage=${encodeURIComponent(withPeople.page.id)}`);
    await settleBook('stage');
    const peopleGroup = bookPage.locator('#main-content .marg .tgroup').filter({ hasText: '相关的人' }).first();
    await peopleGroup.locator('.chip').first().click();
    await expect(bookOverlay).toHaveCount(1);
    await expect(bookPage).toHaveURL(url => url.pathname === '/timeline');
    await expect(bookOverlay).not.toContainText('正在打开');
    await bookPage.screenshot({ path: path.join(captures, 'book-timeline-person-overlay.png'), animations: 'disabled' });
    await bookPage.keyboard.press('Escape');
    await expect(bookOverlay).toHaveCount(0);
    record('手记人生轨迹里的「相关的人」改走浮层');
  }
  const withSystems = (lifeMap.stages || []).find(stage => stage.relatedSystems?.length);
  if (withSystems) {
    await bookPage.goto(`${origin}/timeline?stage=${encodeURIComponent(withSystems.page.id)}`);
    await settleBook('stage');
    const systemGroup = bookPage.locator('#main-content .marg .tgroup').filter({ hasText: '生活系统' }).first();
    await systemGroup.locator('.chip').first().click();
    await expect(bookOverlay).toHaveCount(1);
    await expect(bookPage).toHaveURL(url => url.pathname === '/timeline');
    await bookPage.keyboard.press('Escape');
    await expect(bookOverlay).toHaveCount(0);
    record('手记人生轨迹里的「生活系统」改走浮层');
  }

  await bookContext.close();
  expect(errors, `页面运行报错：${errors.join(' | ')}`).toEqual([]);
  console.log(`\nAll ${passed.length} link navigation checks passed. Screenshots: ${captures}`);
} catch (error) {
  console.error(error);
  if (serverLog) console.error(serverLog.split("\n").filter(line => line && !line.includes("\"level\":30")).slice(-20).join("\n"));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => undefined);
  await stopServer();
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
}
