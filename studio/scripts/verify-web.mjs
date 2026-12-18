import { chromium, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

// 浏览器里的功能验收，按「旅人手记」的界面走：翻书、找一找、编辑、草稿、导入、删除、知识库。
// 用真实构建、匿名工作区和真实点击，不需要模型。先 pnpm build，再 node scripts/verify-web.mjs
// 页签、子页和返回的走查在 verify-book-navigation.mjs；梦境要跑模型，不在这一篇里。
const studio = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'twh-web-check-')));
const linkedRoot = await realpath(await mkdtemp(path.join(os.tmpdir(), 'twh-web-original-')));
const captures = path.join(studio, '.impeccable/reviews/web');
const sampleId = 'sources/Web 验收/浏览器样例';
const samplePath = path.join(root, 'vault/demo/sources/Web 验收/浏览器样例.md');
const sampleRoute = `/page/${sampleId.split('/').map(encodeURIComponent).join('/')}`;
let server, browser, origin, stateRoot, page;
let serverLog = '';
const errors = [], apiFailures = [], passed = [], apiWaiters = new Set();
const record = name => { passed.push(name); console.log(`PASS: ${name}`); };

async function stopServer() {
  if (!server || server.exitCode !== null || server.signalCode !== null) return;
  const exited = once(server, 'exit');
  const timer = setTimeout(() => server.kill('SIGKILL'), 5000);
  server.kill('SIGTERM');
  try { await exited; } finally { clearTimeout(timer); }
}

let failure;
try {
  await mkdir(captures, { recursive: true });
  const filter = file => !['.runtime', '__pycache__', '.DS_Store'].includes(path.basename(file));
  await cp(path.join(studio, '../vault/demo'), path.join(root, 'vault/demo'), { recursive: true, filter });
  await cp(path.join(studio, '../knowledge-engine'), path.join(root, 'knowledge-engine'), { recursive: true, filter });
  await writeFile(path.join(root, 'AGENTS.md'), 'Anonymous browser verification workspace.');
  await writeFile(path.join(root, 'the-way-here.config.yaml'), `version: 3
defaultKnowledgeBase: demo
paths:
  skills: knowledge-engine/skills
  tools: knowledge-engine/tools
  agentInstructions: AGENTS.md
knowledgeBases:
  demo:
    name: 匿名 Web 演示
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
  await mkdir(path.dirname(samplePath), { recursive: true });
  await writeFile(path.join(linkedRoot, '连接原文.md'), '# 连接原文\n\n匿名外部文件夹，仅用于浏览器验收。');
  await writeFile(samplePath, '# 浏览器样例\n\n## 原始片段\n\n仅用于匿名 Web 功能验收。\n\n## 后续记录\n\n测试资料不进入私人知识库。');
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
  const policy = await fetch(`${origin}/api/storage/policy`).then(response => response.json());
  const key = createHash('sha256').update(root).digest('hex').slice(0, 16);
  if (path.basename(policy.stateRoot) !== key || path.basename(path.dirname(policy.stateRoot)) !== 'vaults') throw new Error('Unexpected test state location');
  stateRoot = policy.stateRoot;

  browser = await chromium.launch({ headless: true, channel: 'chrome' }).catch(() => chromium.launch({ headless: true }));
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  // 这一篇走的是手记外观。
  await context.addInitScript(() => localStorage.setItem('desktop.appearance', 'book'));;
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  // 接口报错记下它带的参数、服务端给的原因和它出在哪一组之后；响应体读完才记进去，所以最后断言前要先等 apiWaiters 清空。
  page.on('response', response => {
    const url = new URL(response.url());
    if (!url.pathname.startsWith('/api/') || response.status() < 400) return;
    const waiter = response.json().then(body => body?.error ?? '', () => '').then(reason => { apiFailures.push(`${response.status()} ${url.pathname}${url.search}${reason ? ` (${reason})` : ''} after: ${passed.at(-1) ?? 'start'}`); apiWaiters.delete(waiter); });
    apiWaiters.add(waiter);
  });
  const settle = async id => {
    await expect(page.locator('.book-stage')).toHaveAttribute('data-book-page', id);
    await page.waitForTimeout(120);
    await expect(page.locator('.turn-sheet, .turn-under')).toHaveCount(0);
  };
  const turnTo = route => page.evaluate(to => { history.pushState({}, '', to); window.dispatchEvent(new PopStateEvent('popstate')); }, route);
  const go = async (route, id) => {
    await page.goto(`${origin}/toc`);
    await settle('toc');
    await turnTo(route);
    await settle(id);
  };
  const openPreferences = async () => { await page.locator('.ltabs .gear').click(); await expect(page.locator('.sbd.show .sps-sheet')).toBeVisible(); };
  const notebookRow = name => page.locator('.sbd.show [aria-labelledby="notebooks-heading"] .srow').filter({ hasText: name });

  await page.goto(`${origin}/`);
  await expect(page.locator('.model-onboarding-dialog')).toBeVisible();
  await page.getByRole('button', { name: '稍后配置', exact: true }).click();
  await expect(page.getByRole('heading', { name: '稍后再配置 AI 模型？' })).toBeVisible();
  await page.getByRole('checkbox', { name: '不再提醒我', exact: true }).check();
  await page.getByRole('button', { name: '稍后配置', exact: true }).click();
  await expect(page.locator('.model-onboarding-dialog')).toHaveCount(0);
  record('AI onboarding can be postponed without blocking local browsing');

  const routes = [['/', 'now'], ['/questions', 'talks'], ['/sources', 'logs'], ['/knowledge', 'know'], ['/insights', 'insight'], ['/timeline', 'timeline'], ['/letters', 'letters'], ['/relationships', 'people'], ['/predict-self', 'futures'], ['/dreams', 'dream']];
  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: width === 1024 ? 768 : 900 });
    for (const [route, id] of routes) {
      await go(route, id);
      await expect(page.locator('#main-content [role="alert"]')).toHaveCount(0);
      for (const tab of ['now', 'talks', 'logs', 'know', 'dream']) await expect(page.locator(`#main-navigation [data-tab="${tab}"]`)).toBeVisible();
      await page.screenshot({ path: path.join(captures, `${width}-${route.slice(1) || 'today'}.png`), animations: 'disabled' });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  record('all ten main routes load at desktop and narrow browser widths');

  await go('/search?q=' + encodeURIComponent('浏览器样例'), 'search');
  await page.locator('#main-content [data-catalog] [data-to^="/page/sources/"]').first().click();
  await settle('log');
  await expect(page.locator('#main-content')).toContainText('仅用于匿名 Web 功能验收');
  record('search finds and opens indexed source content');

  await go(sampleRoute, 'log');
  await page.getByRole('button', { name: '展开全文 ›', exact: true }).click();
  await settle('read');
  await expect(page.locator('#main-content .cols.rdr')).toContainText('仅用于匿名 Web 功能验收');
  await page.getByRole('link', { name: /编辑这一页/ }).click();
  await settle('read');
  await expect(page.locator('.editable-document-activate')).toBeVisible();
  await page.locator('.editable-document-activate').press('Enter');
  const editor = page.locator('[data-document-editor]');
  await expect(editor).toBeVisible();
  await editor.press('ControlOrMeta+End');
  await page.keyboard.insertText('\n\n浏览器自动保存验证。');
  await expect.poll(() => readFile(samplePath, 'utf8'), { timeout: 15000 }).toContain('浏览器自动保存验证。');
  await editor.press('Escape');
  await go(`${sampleRoute}?from=source&read=1`, 'read');
  await expect(page.locator('#main-content .cols.rdr')).toContainText('浏览器自动保存验证。');
  record('keyboard editing and autosave persist to the original file, and the reading page shows it');

  await go(`${sampleRoute}?from=source&read=1&edit=1`, 'read');
  const nameInput = page.locator('.document-file-name input');
  await nameInput.fill('浏览器样例改名');
  await nameInput.press('Enter');
  await expect.poll(() => readFile(samplePath.replace('浏览器样例.md', '浏览器样例改名.md'), 'utf8').catch(() => ''), { timeout: 15000 }).toContain('浏览器自动保存验证。');
  await expect(page.locator('.document-file-name input')).toHaveValue('浏览器样例改名');
  // 改名只换地址里的那一页：展开全文和编辑模式都还在（焦点挪到文件名上，编辑本来就结束）。
  expect(new URL(page.url()).searchParams.get('read')).toBe('1');
  expect(new URL(page.url()).searchParams.get('edit')).toBe('1');
  await expect(page.locator('#main-content .document-file-name input')).toHaveValue('浏览器样例改名');
  await page.locator('.editable-document-activate').press('Enter');
  await expect(page.locator('[data-document-editor]')).toBeVisible();
  await expect(page.locator('[data-document-editor]')).toContainText('浏览器自动保存验证。');
  await page.locator('.document-file-name input').fill('浏览器样例');
  await page.locator('.document-file-name input').press('Enter');
  await expect.poll(() => readFile(samplePath, 'utf8').catch(() => ''), { timeout: 15000 }).toContain('浏览器自动保存验证。');
  await page.goto(`${origin}/toc`);
  await settle('toc');
  await turnTo(`${sampleRoute}?from=source&read=1&detached=true&edit=1`);
  await expect(page.locator('.document-readonly-title')).toContainText('浏览器样例');
  await page.locator('.editable-document-body').click();
  await expect(page.locator('[data-document-editor]')).toHaveCount(0);
  record('file rename preserves content; detached reading stays read-only');

  const capture = page.getByRole('textbox', { name: '记一笔', exact: true });
  await go('/', 'now');
  await page.getByRole('button', { name: '打开随手记', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '此刻的记录', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /语音说一段/ }).click();
  await expect(page.getByRole('alert').filter({ hasText: '请在 Mac 客户端中使用麦克风' })).toBeVisible();
  await go('/', 'now');
  await capture.fill('匿名浏览器草稿，不调用真实模型。');
  await expect.poll(async () => {
    const response = await fetch(`${origin}/api/capture/history?knowledgeBaseId=demo`).then(value => value.json());
    return response.entries.some(entry => entry.text === '匿名浏览器草稿，不调用真实模型。');
  }).toBe(true);
  await page.getByRole('button', { name: '暂存', exact: true }).click();
  await expect(capture).toHaveValue('');
  await page.getByRole('button', { name: /历史记录/ }).click();
  await page.getByRole('button', { name: '恢复续写', exact: true }).click();
  await expect(capture).toHaveValue('匿名浏览器草稿，不调用真实模型。');
  await page.locator('.folder-note').click();
  const folderDialog = page.getByRole('dialog', { name: '保存位置', exact: true });
  await folderDialog.getByRole('textbox', { name: '新文件夹名称', exact: true }).fill('浏览器草稿目录');
  await folderDialog.getByRole('button', { name: '创建文件夹', exact: true }).click();
  await folderDialog.getByRole('button', { name: '确定', exact: true }).click();
  await expect(page.locator('.folder-note')).toContainText('浏览器草稿目录');
  record('browser draft autosave, history, restore and destination folder work; native features explain their availability');

  // 每一节从目录开始：点一条翻过去是一页纸，纸上的标题就是那一条，「‹」翻回目录；分类页签把目录收窄到一类。
  const entries = page.locator('#main-content [data-catalog] [data-entry]');
  const stages = page.locator('#main-content [data-catalog] [data-to^="/timeline?stage="]');
  const sheetTitle = page.locator('#main-content .sheet .en-t');
  await go('/insights', 'insight');
  await expect(entries.first()).toBeVisible();
  const every = await entries.count();
  await page.locator('#main-content .fold button', { hasText: '反复循环' }).click();
  await expect(page.locator('#main-content .cc-h')).toHaveCount(1);
  expect(await entries.count()).toBeLessThan(every);
  // 纸页的地址带着分类，「‹」翻回的是这一类的目录。
  await page.locator('#main-content .fold button', { hasText: '个人主线' }).click();
  await expect(page.locator('#main-content .cc-h .cap')).toHaveText('个人主线');
  const picked = (await entries.nth(1).locator('.nm').innerText()).trim();
  await entries.nth(1).click();
  await settle('icard');
  await expect(sheetTitle).toHaveText(picked);
  await page.locator('#main-content .top .home', { hasText: '理解自己' }).click();
  await settle('insight');
  await expect(page.locator('#main-content .fold button.on')).toContainText('个人主线');
  await expect(entries).toHaveCount(2);
  await go('/timeline', 'timeline');
  await expect(stages.first()).toBeVisible();
  const stageName = (await stages.nth(1).locator('.nm').innerText()).trim();
  await stages.nth(1).click();
  await settle('stage');
  await expect(sheetTitle).toHaveText(stageName);
  await go('/letters', 'letters');
  await expect(entries.first()).toBeVisible();
  await page.getByRole('button', { name: '＋ 主动写一封', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: '合上', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await go('/questions', 'talks');
  await page.locator('#main-content [data-to^="/focus/"]').first().click();
  await settle('talk');
  await expect(page.locator('.talk-dock .context-agent-composer textarea')).toBeVisible();
  record('a catalog entry turns onto its own page and the back link returns; kind tabs narrow the catalog; the letter composer and a topic conversation open');

  // 页内浮层是正文区里的一张纸，只盖标题以下；翻到头的按钮禁用，往回翻落在上一栏。
  await go('/letters', 'letters');
  await page.getByRole('button', { name: '＋ 主动写一封', exact: true }).click();
  const paper = page.getByRole('dialog');
  await expect(paper).toBeVisible();
  const [paperBox, bodyBox] = await Promise.all([paper.boundingBox(), page.locator('#main-content .in > .wr').boundingBox()]);
  // 书按视口缩放，边距会带上小数，留出一像素半的余量。
  expect(Math.abs(paperBox.x - (bodyBox.x - 10))).toBeLessThan(1.5);
  expect(Math.abs(paperBox.y - (bodyBox.y - 6))).toBeLessThan(1.5);
  await expect(page.locator('#main-content .ph .h1')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const folio = page.locator('#main-content .pf .pgi');
  const flips = page.locator('#main-content .pf button');
  const still = () => expect(page.locator('.turn-sheet, .turn-under')).toHaveCount(0);
  // 右下角同一时间只有一个向前的控件：还有下一栏时是「接下页」，到最后一栏才是页脚的「下一页」，到头时它是灰的。
  const more = page.locator('#main-content .in .more');
  const forward = async () => {
    if (await more.count()) await more.click(); else await flips.last().click();
    await still();
  };
  // 目录有长短：回信的目录一页放得下，两头都是灰的；理解自己的目录有好几页，翻到头才灰。
  await expect(flips.first()).toBeDisabled();
  if (!(await more.count())) await expect(flips.last()).toBeDisabled();
  await go('/insights', 'insight');
  await expect(folio).toHaveText(/第 1 \/ \d+ 页/);
  await forward();
  await expect(folio).toHaveText(/第 2 \/ \d+ 页/);
  await flips.first().click();
  await still();
  await expect(folio).toHaveText(/第 1 \/ \d+ 页/);
  for (let turn = 0; turn < 10 && await more.count(); turn++) await forward();
  await expect(flips.last()).toBeDisabled();
  // 目录翻到头就停。一条理解的纸页翻到最后一栏再往前翻是下一条；「‹ 上一条」回来还是这一条，落在它的最后一栏。
  await go('/insights?it=line', 'insight');
  await entries.first().click();
  await settle('icard');
  await expect(flips.first()).toBeDisabled();
  while (await more.count()) await forward();
  const firstName = (await sheetTitle.innerText()).trim();
  await flips.last().click();
  await still();
  await expect(page.locator('#main-content .top .tr')).toContainText('2 / 2');
  await expect(sheetTitle).not.toHaveText(firstName);
  await page.getByRole('button', { name: '‹ 上一条', exact: true }).click();
  await still();
  await expect(page.locator('#main-content .top .tr')).toContainText('1 / 2');
  await expect(sheetTitle).toHaveText(firstName);
  await go('/sources', 'logs');
  const records = page.locator('#main-content .idx > button');
  await records.nth(1).click();
  await settle('log');
  await expect(page.locator('#main-content .top .tr')).toContainText('2 / ');
  await page.locator('#main-content .pf button').first().click();
  await settle('log');
  await expect(page.locator('#main-content .top .tr')).toContainText('1 / ');
  record('the page overlay covers only the body; paging stops at both ends, and a sheet that runs out of columns turns on to the next item');
  // 翻页还没停就点窄栏里的「原文」：这一下要落得住，浮层照常打开，盖在正文区上。
  await go('/insights?it=line', 'insight');
  await entries.first().click();
  await page.locator('#main-content .stc .chip', { hasText: '原文' }).first().click();
  const sourcePaper = page.getByRole('dialog');
  await expect(sourcePaper).toBeVisible();
  await expect(page.locator('#main-content .in > .wr').getByRole('dialog')).toHaveCount(1);
  await still();
  await page.keyboard.press('Escape');
  await expect(sourcePaper).toHaveCount(0);
  record('a click on the margin while the page is still turning still lands, and the reader opens over the body');

  // 事件页自己不是记录：一段一段往下翻，浮层里回到它链回的那篇生活记录。
  await go('/timeline', 'timeline');
  let traced = false;
  await stages.first().click();
  await settle('stage');
  for (let index = 0; index < 12 && !traced; index += 1) {
    const events = page.locator('#main-content .evl .evr');
    for (let at = 0; at < await events.count() && !traced; at += 1) {
      await events.nth(at).click();
      // 纸脚上有没有「在生活记录中打开」，要等这一页和生活记录清单都读回来才定；在那之前纸脚标着 aria-busy。
      const foot = page.locator('#main-content .ovl .ovf');
      await expect(foot).toBeVisible();
      await expect(foot).not.toHaveAttribute('aria-busy', 'true');
      await expect(foot.locator('a')).not.toHaveCount(0);
      const back = foot.getByRole('link', { name: '在生活记录中打开 ›', exact: true });
      if (await back.count()) {
        await back.click();
        await settle('log');
        traced = true;
      } else {
        await expect(page.getByRole('dialog')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
      }
    }
    if (traced) break;
    const next = page.getByRole('button', { name: '下一段 ›', exact: true });
    if (await next.isDisabled()) break;
    await next.click();
    await settle('stage');
  }
  expect(traced).toBe(true);
  record('an event opened from the timeline leads back to the life record it cites');

  // 小狗一直在呼吸，按坐标点；Esc 合上或者用键盘按面板自己的「关闭」，焦点都回到小狗。
  const dog = page.locator('button.cbot');
  const dogBox = await dog.boundingBox();
  await page.mouse.click(dogBox.x + dogBox.width / 2, dogBox.y + dogBox.height / 2);
  await expect(page.locator('.floating-agent-panel.is-open')).toBeVisible();
  await expect(dog).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(page.locator('.floating-agent-panel.is-open')).toHaveCount(0);
  await expect(dog).toHaveAttribute('aria-expanded', 'false');
  await expect(dog).toBeFocused();
  await page.mouse.click(dogBox.x + dogBox.width / 2, dogBox.y + dogBox.height / 2);
  await expect(page.locator('.floating-agent-panel.is-open')).toBeVisible();
  await page.locator('.floating-agent-panel.is-open [aria-label="关闭对话窗口"]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.floating-agent-panel.is-open')).toHaveCount(0);
  await expect(dog).toBeFocused();
  record('the companion panel opens from the dog button and closes back onto it');

  await go('/sources/files', 'files');
  const expandFolders = page.getByRole('button', { name: '展开文件夹栏', exact: true });
  if (await expandFolders.isVisible()) await expandFolders.click();
  const folderPrompt = async dialog => {
    if (dialog.type() === 'prompt') await dialog.accept(linkedRoot);
    else if (dialog.type() === 'confirm') await dialog.accept();
    else throw new Error(`Unexpected native dialog: ${dialog.type()}`);
  };
  page.on('dialog', folderPrompt);
  await page.getByRole('button', { name: '打开文件夹…', exact: false }).click();
  await expect(page.getByRole('button', { name: '连接原文.md', exact: true })).toBeVisible();
  page.off('dialog', folderPrompt);
  await page.getByRole('button', { name: '连接原文.md', exact: true }).click();
  await expect(page.locator('.source-preview')).toContainText('匿名外部文件夹，仅用于浏览器验收。');
  const connections = await fetch(`${origin}/api/source-connections`).then(response => response.json());
  expect(connections).toHaveLength(1);
  const externalRoot = page.getByRole('tree', { name: '文件夹树' }).locator(`[data-folder="外部来源/${connections[0].id}"]`);
  await externalRoot.hover();
  await externalRoot.getByRole('button', { name: /更多文件夹操作/ }).click();
  await expect(page.getByRole('menuitem', { name: '重命名', exact: true })).toHaveCount(0);
  await page.getByRole('menuitem', { name: '从列表移除', exact: true }).click();
  await expect(externalRoot).toHaveCount(0);
  expect(await fetch(`${origin}/api/source-connections`).then(response => response.json())).toEqual([]);
  expect(await readFile(path.join(linkedRoot, '连接原文.md'), 'utf8')).toContain('匿名外部文件夹');
  record('folder menu matches App: open original folder, remove list entry and preserve original files');

  for (const modifier of ['Meta', 'Control']) {
    await go('/', 'now');
    let prompts = 0;
    const rejectFolderPrompt = async dialog => { prompts++; await dialog.dismiss(); };
    page.on('dialog', rejectFolderPrompt);
    await page.keyboard.press(`${modifier}+o`);
    await expect(page.getByRole('dialog', { name: '带一段记录进来', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await go('/sources', 'logs');
    await page.keyboard.press(`${modifier}+o`);
    await expect(page.getByRole('dialog', { name: '带一段记录进来', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    page.off('dialog', rejectFolderPrompt);
    expect(prompts).toBe(0);
  }
  record('Cmd/Ctrl+O matches native import menu, with no folder prompt');

  async function importFile(kind, file, action = '导入 1 个文件') {
    await go('/sources', 'logs');
    await page.getByRole('link', { name: '导入资料', exact: true }).click();
    await settle('files');
    const dialog = page.getByRole('dialog', { name: '带一段记录进来', exact: true });
    await dialog.locator('.import-type-grid button').filter({ hasText: kind }).click();
    await dialog.locator('input[name="import-files"]').setInputFiles(file);
    await dialog.getByRole('button', { name: '下一步', exact: true }).click({ timeout: 30000 });
    await dialog.getByRole('button', { name: action, exact: true }).click();
    await expect(dialog).toHaveCount(0, { timeout: 30000 });
  }
  await importFile('聊天记录', { name: 'web-chat.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
    title: '匿名浏览器对话', messages: [{ role: 'user', content: '今天试着记录一件小事。' }, { role: 'assistant', content: '这是一条虚构的验收回复。' }],
  })) });
  let imported = await fetch(`${origin}/api/imports`).then(response => response.json());
  expect(imported.some(batch => batch.channel === 'chatgpt' && batch.files.length)).toBe(true);
  const csv = [
    '支付宝交易记录明细查询',
    '交易号,商家订单号,交易创建时间,付款时间,最近修改时间,交易来源地,类型,交易对方,商品名称,金额（元）,收/支,交易状态,服务费（元）,成功退款（元）,备注,资金状态',
    '0000000000000000000000000001,anonymous-order,2026-01-01 12:00:00,2026-01-01 12:00:00,2026-01-01 12:00:00,其他,即时到账交易,匿名便利店,测试消费,5.00,支出,交易成功,0.00,0.00,,已支出',
  ].join('\r\n');
  await importFile('消费账单', { name: 'web-bill.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  imported = await fetch(`${origin}/api/imports`).then(response => response.json());
  expect(imported.some(batch => batch.channel === 'alipay' && batch.files.length)).toBe(true);
  const photo = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 32; canvas.height = 32;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 32, 32);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await importFile('照片', { name: 'web-photo.png', mimeType: 'image/png', buffer: Buffer.from(photo, 'base64') }, '开始认人物');
  // 记忆工作台开着的时候不出屏幕，五个页签都点得到。
  const workbench = page.getByRole('dialog', { name: '照片记忆', exact: true });
  await expect(workbench).toBeVisible();
  const [workbenchBox, tabsBox] = await Promise.all([workbench.boundingBox(), page.locator('#main-navigation').boundingBox()]);
  expect(workbenchBox.x).toBeGreaterThanOrEqual(0);
  expect(workbenchBox.x + workbenchBox.width).toBeLessThanOrEqual(tabsBox.x);
  expect(workbenchBox.y + workbenchBox.height).toBeLessThanOrEqual(900);
  for (const tab of ['now', 'talks', 'logs', 'know', 'dream']) {
    expect(await page.locator(`#main-navigation [data-tab="${tab}"]`).evaluate(element => { const box = element.getBoundingClientRect(); const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2); return element.contains(hit); })).toBe(true);
  }
  await page.getByRole('button', { name: '关闭照片记忆', exact: true }).click();
  await expect(workbench).toHaveCount(0);
  record('the memory workbench stays on screen and leaves every tab clickable');
  imported = await fetch(`${origin}/api/imports`).then(response => response.json());
  expect(imported.some(batch => batch.channel === 'photos' && batch.files.length)).toBe(true);
  record('chat, Alipay CSV and photo imports complete through the real Web API without an AI service');

  await go('/sources/files?q=' + encodeURIComponent('浏览器样例'), 'files');
  const sampleRow = page.locator('.source-file-row').filter({ has: page.getByRole('button', { name: '浏览器样例.md', exact: true }) });
  await expect(sampleRow).toHaveCount(1);
  await sampleRow.getByRole('button', { name: '更多文件操作：浏览器样例', exact: true }).click();
  await page.getByRole('menuitem', { name: '删除', exact: true }).click();
  await page.getByRole('button', { name: '删除文件', exact: true }).click();
  await expect.poll(() => readFile(samplePath, 'utf8').then(() => true, error => error.code === 'ENOENT' ? false : Promise.reject(error))).toBe(false);
  record('source search and confirmed file deletion update the underlying library');

  await go('/', 'now');
  await openPreferences();
  await page.getByRole('button', { name: '新建一个笔记本', exact: true }).click();
  await page.getByRole('textbox', { name: '笔记本名称', exact: true }).fill('匿名隔离测试库');
  await page.getByRole('button', { name: '创建并开始', exact: true }).click();
  await expect.poll(async () => (await fetch(`${origin}/api/vault`).then(value => value.json())).knowledgeBases.length).toBe(2);
  await expect(capture).toHaveValue('');
  await go('/letters', 'letters');
  await openPreferences();
  await expect(notebookRow('匿名隔离测试库')).toContainText('正在翻看');
  await notebookRow('匿名 Web 演示').getByRole('button', { name: '打开', exact: true }).click();
  await go('/', 'now');
  await expect(capture).toHaveValue('匿名浏览器草稿，不调用真实模型。');
  await openPreferences();
  await notebookRow('匿名隔离测试库').getByRole('button', { name: '删除', exact: true }).click();
  await page.getByRole('button', { name: '删除笔记本', exact: true }).click();
  await expect.poll(async () => (await fetch(`${origin}/api/vault`).then(value => value.json())).knowledgeBases.length).toBe(1);
  await expect(capture).toHaveValue('匿名浏览器草稿，不调用真实模型。');
  record('knowledge-base creation, switching, isolated drafts and deletion work from preferences');

  for (const route of ['/capture', '/preferences', '/preferences?tab=ai', '/privacy']) {
    await page.goto(`${origin}${route}`);
    await expect(page.locator('main')).toBeVisible();
    await expect(page.locator('.model-onboarding-dialog')).toHaveCount(0);
  }
  await page.goto(`${origin}/preferences?tab=ai`);
  await expect(page.locator('.sbd.show .sps-sheet')).toBeVisible();
  record('capture, preferences and privacy routes render without runtime or API errors');

  expect(errors).toEqual([]);
  await Promise.all([...apiWaiters]);
  expect(apiFailures).toEqual([]);
  console.log(`Web verification passed: ${passed.length} groups. Real AI generation and macOS permissions are outside this anonymous browser run.`);
} catch (error) {
  failure = error;
}

const cleanup = await Promise.allSettled([browser?.close(), stopServer()]);
const leftover = cleanup.filter(result => result.status === 'rejected').map(result => String(result.reason));
if (server?.pid) { let alive = true; try { process.kill(server.pid, 0); } catch { alive = false; } if (alive) leftover.push('Verification server is still running'); }
if (origin) { const response = await fetch(`${origin}/api/health`).catch(() => null); if (response?.ok) leftover.push('Verification port is still listening'); }
if (stateRoot) await rm(stateRoot, { recursive: true, force: true });
await rm(root, { recursive: true, force: true });
await rm(linkedRoot, { recursive: true, force: true });
if (failure) throw failure;
if (leftover.length) throw new Error(leftover.join(' '));
console.log('Verification browser, server, port and anonymous state cleaned up.');
