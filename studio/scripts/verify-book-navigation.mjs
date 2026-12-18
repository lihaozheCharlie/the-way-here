import { chromium, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { cp, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

// 「旅人手记」的走查：点每个页签，再沿着入口点进每个子页，页签仍然能点，也能回到上一级。
// 用真实构建和匿名演示库，不需要模型。先 pnpm build，再 node scripts/verify-book-navigation.mjs
const studio = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'twh-book-nav-')));
let server, browser, origin, stateRoot, page;
let serverLog = '';
const errors = [], passed = [], skipped = [];
const record = name => { passed.push(name); console.log(`PASS: ${name}`); };

const tabs = [['now', 'now'], ['talks', 'talks'], ['logs', 'logs'], ['know', 'know'], ['dream', 'dream']];
const click = (selector, page) => ({ selector, page });
const type = (selector, page, input, text) => ({ selector, page, input, text });
const toPoints = [click('[data-to="/dreams/points"]', 'dpoints')];
const toPeople = [click('[data-to="/relationships"]', 'people')];
const to = { insight: '/insights', timeline: '/timeline', letters: '/letters', people: '/relationships' };
// 一节的目录里，第一条能点过去的行。
const firstEntry = (page, selector = '[data-catalog] [data-entry]') => click(selector, page);
const subpages = [
  ['talks', [['talk', 'talks', [click('[data-to^="/focus/"]', 'talk')], true]]],
  ['logs', [['log', 'logs', [click('[data-to^="/page/"]', 'log')], true], ['files', 'logs', [click('[data-to="/sources/files"]', 'files')], false]]],
  ['know', [
    ...['insight', 'timeline', 'letters', 'people'].map(id => [id, 'know', [click(`[data-to="${to[id]}"]`, id)], false]),
    // 目录里点一条翻过去是一页纸；纸上的「‹」翻回这一节的目录。点一个人直接翻到他那一页。
    ['icard', 'insight', [click(`[data-to="${to.insight}"]`, 'insight'), firstEntry('icard')], true],
    ['stage', 'timeline', [click(`[data-to="${to.timeline}"]`, 'timeline'), firstEntry('stage', '[data-catalog] [data-to^="/timeline?stage="]')], true],
    ['letter', 'letters', [click(`[data-to="${to.letters}"]`, 'letters'), firstEntry('letter')], true],
    ['read', 'people', [...toPeople, firstEntry('read')], true],
  ]],
  ['dream', [
    ['dpoints', 'dream', toPoints, false],
    ['dins', 'dream', [click('[data-to="/dreams/insights"]', 'dins')], false],
    ['ddesc', 'dpoints', [type('form.ask .btn.red', 'ddesc', 'form.ask input', '如果当年我选了另一个专业')], false],
    // 入梦点是目录：点一行直接翻到入梦准备。
    ['dprep', 'dpoints', [...toPoints, click('[data-catalog] [data-entry]', 'dprep')], true],
  ]],
  // 看见未来在目录的「梦境」下面，不在梦境首页的页眉上：先回到目录，再点进去、点开一条路。
  ['toc', [
    ['futures', 'dream', [click('[data-to="/predict-self"]', 'futures')], false],
    ['future', 'futures', [click('[data-to="/predict-self"]', 'futures'), firstEntry('future')], true],
  ]],
];

async function stopServer() {
  if (!server || server.exitCode !== null || server.signalCode !== null) return;
  const exited = once(server, 'exit');
  const timer = setTimeout(() => server.kill('SIGKILL'), 5000);
  server.kill('SIGTERM');
  try { await exited; } finally { clearTimeout(timer); }
}

let failure;
try {
  const filter = file => !['.runtime', '__pycache__', '.DS_Store'].includes(path.basename(file));
  await cp(path.join(studio, '../vault/demo'), path.join(root, 'vault/demo'), { recursive: true, filter });
  await cp(path.join(studio, '../knowledge-engine'), path.join(root, 'knowledge-engine'), { recursive: true, filter });
  await writeFile(path.join(root, 'AGENTS.md'), 'Anonymous notebook verification workspace.');
  await writeFile(path.join(root, 'the-way-here.config.yaml'), `version: 3
defaultKnowledgeBase: demo
paths:
  skills: knowledge-engine/skills
  tools: knowledge-engine/tools
  agentInstructions: AGENTS.md
knowledgeBases:
  demo:
    name: 匿名手记演示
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
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await context.addInitScript(() => localStorage.setItem('desktop.appearance', 'book'));
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));

  const stage = () => page.locator('.book-stage');
  const tabButton = tab => page.locator(`#main-navigation [data-tab="${tab}"]`);
  const settled = async id => {
    await expect(stage()).toHaveAttribute('data-book-page', id);
    await page.waitForTimeout(120);
    await expect(page.locator('.turn-sheet, .turn-under')).toHaveCount(0);
  };
  const openTab = async tab => { await tabButton(tab).click(); await settled(tab); };
  const toDirectory = async () => { await page.locator('#main-content .top .home').first().click(); await settled('toc'); };
  const reach = async (tab, steps, needsData) => {
    // toc 不是页签：从哪个页签出发都一样，点书签带子回到目录。
    if (tab === 'toc') { await openTab('dream'); await page.locator('.ribbon').click(); await settled('toc'); } else await openTab(tab);
    for (const step of steps) {
      const target = page.locator(`#main-content ${step.selector}`).first();
      if (needsData && !(await target.waitFor({ state: 'attached', timeout: 5000 }).then(() => true, () => false))) return false;
      if (step.input) await page.locator(`#main-content ${step.input}`).first().fill(step.text);
      await target.click();
      await settled(step.page);
    }
    return true;
  };

  await page.goto(`${origin}/`);
  await expect(page.locator('.model-onboarding-dialog')).toBeVisible();
  await page.getByRole('button', { name: '稍后配置', exact: true }).click();
  await page.getByRole('checkbox', { name: '不再提醒我', exact: true }).check();
  await page.getByRole('button', { name: '稍后配置', exact: true }).click();
  await expect(page.locator('.model-onboarding-dialog')).toHaveCount(0);
  await expect(stage()).toHaveAttribute('data-book-closed', 'true');
  // 书合着时，键盘走不进书页、页签和书脊。
  await page.evaluate(() => document.activeElement?.blur());
  const stops = [];
  for (let step = 0; step < 5; step += 1) {
    await page.keyboard.press('Tab');
    stops.push(await page.evaluate(() => Boolean(document.activeElement?.closest('#main-content, #main-navigation, .shut, .ribbon'))));
  }
  expect(stops).not.toContain(true);
  record('书合着时，键盘走不进书页和页签');
  await page.locator('.cover').click();
  await settled('toc');
  record('封面翻开来是目录');
  await page.locator('#main-content [data-to="/insights"]').click();
  await settled('insight');
  await toDirectory();
  record('目录里的条目点得进去，回目录有路');

  for (const [tab, homeId] of tabs) {
    await openTab(tab);
    record(`页签「${tab}」点得到，落在 ${homeId}`);
  }

  await page.waitForTimeout(500);
  await tabButton('talks').click();
  await expect(page.locator('.turn-sheet')).toHaveCount(1);
  await tabButton('know').click();
  await settled('know');
  record('翻页途中页签仍然能点');

  for (const [tab, entries] of subpages) {
    for (const [id, parent, steps, needsData] of entries) {
      if (!(await reach(tab, steps, needsData))) {
        skipped.push(`${tab} → ${id}`);
        continue;
      }
      record(`从「${tab}」点到了 ${id}`);
      const next = tabs[(tabs.findIndex(([name]) => name === tab) + 1) % tabs.length];
      await tabButton(next[0]).click();
      await settled(next[1]);
      await reach(tab, steps, needsData);
      await page.locator('#main-content .top .home').last().click();
      await settled(parent);
      record(`${id} 上页签能点，也能回到 ${parent}`);
    }
  }

  await page.locator('.ribbon').click();
  await settled('toc');
  await page.locator('#main-content .toc-find input').fill('杭州');
  await page.keyboard.press('Enter');
  await settled('search');
  record('目录上写一个词，翻到找一找');
  const found = page.locator('#main-content [data-catalog] [data-to]').first();
  if (await found.waitFor({ state: 'attached', timeout: 5000 }).then(() => true, () => false)) {
    await found.click();
    await expect(stage()).toHaveAttribute('data-book-page', /^(read|log)$/);
    await page.waitForTimeout(120);
    await expect(page.locator('.turn-sheet, .turn-under')).toHaveCount(0);
    record('找一找的结果点得进去');
    await page.locator('#main-content .top .home').last().click();
    await settled(/^(know|logs)$/);
    record('从找到的那一页能回到上一级');
  } else skipped.push('search → result');

  await tabButton('dream').focus();
  await page.keyboard.press('Enter');
  await settled('dream');
  record('页签用键盘能到');
  await reach('dream', toPoints);
  await page.locator('#main-content .top .home').last().focus();
  await page.keyboard.press('Enter');
  await settled('dream');
  record('返回上一级用键盘能回');
  await page.locator('.ribbon').click();
  await settled('toc');
  record('书签带子从子页回到目录');

  // 书开着还是合着，刷新之后保持原样。
  await page.reload();
  await expect(stage()).toHaveAttribute('data-book-closed', 'false');
  await settled('toc');
  await page.locator('button.shut').click();
  await expect(stage()).toHaveAttribute('data-book-closed', 'true');
  await page.reload();
  await expect(stage()).toHaveAttribute('data-book-closed', 'true');
  record('书开着或合上，刷新之后保持原样');

  expect(errors).toEqual([]);
  console.log(`Book navigation passed: ${passed.length} checks${skipped.length ? `; no data in the demo notebook for: ${skipped.join(', ')}` : ''}.`);
} catch (error) {
  failure = error;
}

const cleaned = await Promise.allSettled([browser?.close(), stopServer()]);
const leftover = cleaned.filter(result => result.status === 'rejected').map(result => String(result.reason));
if (server?.pid) { let alive = true; try { process.kill(server.pid, 0); } catch { alive = false; } if (alive) leftover.push('Verification server is still running'); }
if (origin) { const response = await fetch(`${origin}/api/health`).catch(() => null); if (response?.ok) leftover.push('Verification port is still listening'); }
if (stateRoot) await rm(stateRoot, { recursive: true, force: true });
await rm(root, { recursive: true, force: true });
if (failure) throw failure;
if (leftover.length) throw new Error(leftover.join(' '));
console.log('Verification browser, server, port and anonymous state cleaned up.');
