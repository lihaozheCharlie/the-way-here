import { _electron as electron, expect } from '@playwright/test';
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { dragRegionFindings } from './drag-regions.mjs';
import { reportMissingEnglish, writeBookAppearance, writeLocale } from './book-session.mjs';

// 「旅人手记」的走查：像一个人那样把常用的几条路走一遍，数一路上出了什么错。每一步先做事、等它该出现的东西出现、
// 截一张图，再查这一页；哪一步没走成自己就算一个错，接着往下走。
// 用真实构建和匿名演示库，不需要模型。先 pnpm build，再 node scripts/verify-journey.mjs [--width n --height n] [--locale zh|en]
// node scripts/verify-journey.mjs --self-test：往第一页里埋六个已知的毛病，核对检查抓不抓得到。
// 原生菜单的快捷键（⌘K、⌘N、⇧⌘F）不认脚本送出的按键，这里直接点拥有这个快捷键的菜单项。
const { values: flags } = parseArgs({ options: { width: { type: 'string' }, height: { type: 'string' }, locale: { type: 'string' }, 'self-test': { type: 'boolean' } } });
for (const size of [flags.width, flags.height]) if (size && !/^\d+$/.test(size)) throw new Error('--width and --height take whole numbers of pixels');
if (flags.locale && !['zh', 'en'].includes(flags.locale)) throw new Error('--locale takes zh or en');

// 一步 = { id, journey, status: "done" | "skipped", screenshot, defects: [{ kind, detail }], warnings: [{ kind, detail }], truncated: [{ detail }] }
// truncated 是设计上就截短了的地方（省略号、只留几行），不数，只记在 index.json 里备查。
// 一次走查 = { startedAt, window: { width, height }, locale, steps: Step[] }
const studio = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pad = value => String(value).padStart(2, '0');
const started = new Date();
const shots = path.join(studio, '.impeccable/reviews/journey', `${started.getFullYear()}-${pad(started.getMonth() + 1)}-${pad(started.getDate())}-${pad(started.getHours())}-${pad(started.getMinutes())}-${pad(started.getSeconds())}`);
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'twh-journey-')));
const profile = path.join(root, 'profile');
const run = { startedAt: started.toISOString(), locale: flags.locale ?? 'zh', steps: [] };
const events = [];   // { page, kind, detail }，每一步查完就清空
let app, origin, main, stateRoot, appLog = '';
const watched = new Set();

let cleaning;
const cleanup = () => cleaning ??= (async () => {
  const leftover = [];
  try {
    const pids = app ? await app.evaluate(({ app }) => app.getAppMetrics().map(item => item.pid)).catch(() => []) : [];
    await app?.close().catch(() => {});
    const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const deadline = Date.now() + 5000;
    while (pids.some(alive) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
    if (pids.filter(alive).length) leftover.push(`journey processes still running: ${pids.filter(alive).join(', ')}`);
  } finally {
    if (stateRoot) await rm(stateRoot, { recursive: true, force: true });
    await rm(root, { recursive: true, force: true });
  }
  return leftover;
})();
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void cleanup().finally(() => process.exit(130)); });

function watch(page) {
  if (watched.has(page)) return;
  watched.add(page);
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => events.push({ page, kind: 'script error', detail: error.message.slice(0, 200) }));
  page.on('console', message => {
    const status = /^Failed to load resource: the server responded with a status of (\d+)/.exec(message.text());
    // 接口没回来好事，浏览器自己也会打一行；那一条已经按「failed request」数过，不重复。
    if (message.type() === 'error' && !(status && Number(status[1]) >= 400 && new URL(message.location().url).pathname.startsWith('/api/'))) events.push({ page, kind: 'console error', detail: message.text().slice(0, 200) });
    // 英文走查打开了缺译警告：经过 t() 却没有英文的字符串都算缺陷。
    if (message.type() === 'warning' && message.text().startsWith('[i18n] missing en:')) events.push({ page, kind: 'missing English', detail: message.text().slice(0, 200) });
  });
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.origin === origin && url.pathname.startsWith('/api/') && response.status() >= 400) events.push({ page, kind: 'failed request', detail: `${response.request().method()} ${url.pathname}${url.search} → ${response.status()}` });
  });
}

// 在页面里查这一页。传给 page.evaluate，不能引用外面任何东西。
function pageFindings() {
  const defects = [], warnings = [], truncated = [];
  const CONTROL = 'button, a[href], input, select, textarea, [role="button"]';
  const styles = new Map();
  const styleOf = element => { let style = styles.get(element); if (!style) { style = getComputedStyle(element); styles.set(element, style); } return style; };
  const rectOf = element => element.getBoundingClientRect();
  const tenth = value => Math.floor(value * 10) / 10;   // 往小里取，不说 16 其实不到 16
  // 像写选择器那样指一个元素：标签、id 或第一个 class、它自己的名字（控件才有）。
  const describe = element => {
    const { left, top } = rectOf(element);
    const kind = typeof element.className === 'string' ? element.className.trim().split(/\s+/)[0] : '';
    const place = element.id ? `#${element.id}` : kind ? `.${kind}` : '';
    const own = element.getAttribute('aria-label') || element.placeholder || element.title || (element.children.length ? '' : element.textContent);
    const name = (own || '').trim().replace(/\s+/g, ' ');
    return `${element.tagName.toLowerCase()}${place}${name ? ` "${name.slice(0, 24)}"` : ''} at ${Math.round(left)},${Math.round(top)}`;
  };
  // 画出来了，而且人有办法去点它。合着的 <details> 里的东西量得出位置，但既不画也点不到；
  // 只读屏软件才看得到的那些框只有一像素宽，也不算。
  const painted = element => element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const operable = element => {
    const box = rectOf(element);
    return box.width >= 2 && box.height >= 2 && painted(element) && styleOf(element).pointerEvents !== 'none' && !element.closest('[inert]');
  };
  // 被会裁切或滚动的祖先、再被窗口裁过之后，它还剩哪一块。
  const seen = element => {
    const box = rectOf(element);
    let left = Math.max(0, box.left), top = Math.max(0, box.top), right = Math.min(innerWidth, box.right), bottom = Math.min(innerHeight, box.bottom);
    for (let node = element; node; node = node.parentElement) {
      const { overflowX, overflowY } = styleOf(node);
      if (overflowX === 'visible' && overflowY === 'visible') continue;
      const area = rectOf(node);
      if (overflowX !== 'visible') { left = Math.max(left, area.left); right = Math.min(right, area.right); }
      if (overflowY !== 'visible') { top = Math.max(top, area.top); bottom = Math.min(bottom, area.bottom); }
    }
    return right > left && bottom > top ? { left, top, right, bottom } : null;
  };
  // 「跳到主要内容」这类链接本来就停在窗口外面，焦点到了才进来，不算被裁掉。
  const parked = element => {
    const link = element.closest('a[href^="#"]');
    if (!link) return false;
    const box = rectOf(link);
    return box.bottom <= 0 || box.top >= innerHeight || box.right <= 0 || box.left >= innerWidth;
  };
  // 离它最近、在这条轴上把内容裁掉的那一层；中间隔着能滚动的就不算，人滚一下看得到。
  const cutBy = (element, axis) => {
    for (let node = element; node && node !== document.documentElement; node = node.parentElement) {
      const overflow = axis === 'x' ? styleOf(node).overflowX : styleOf(node).overflowY;
      if (overflow === 'visible') continue;
      return /^(hidden|clip)$/.test(overflow) ? node : null;
    }
    return null;
  };
  // 末尾带省略号、或者只留几行的，是有意截短。
  const onPurpose = node => styleOf(node).textOverflow.includes('ellipsis') || styleOf(node).webkitLineClamp !== 'none';

  // onScreen 是露在窗口里的控件的名字，写法同 drag-regions.mjs，用来把「卡在拖动区」的名单里看不见的去掉。
  const controls = [...document.querySelectorAll(CONTROL)].filter(operable), onScreen = [];
  for (const control of controls) {
    if (!seen(control)) continue;
    onScreen.push(control.getAttribute('aria-label') || control.textContent.trim().slice(0, 20) || control.tagName);
    const box = rectOf(control);
    if (Math.min(box.width, box.height) < 16) warnings.push({ kind: 'small control', detail: `${describe(control)} is ${tenth(box.width)}x${tenth(box.height)}` });
  }
  // 有弹层开着时只查弹层里面的控件有没有被盖住：底下的本来就是压着的。
  const layers = document.querySelectorAll('[aria-modal="true"], .sbd.show, .command-palette-layer');
  const layer = layers[layers.length - 1];
  // 被能滚动的那一层裁掉一截的，先滚到整块露出来再查，同 cutBy 的道理：人滚一下就点得到的不算被盖住。查完滚回原处。
  // 位置量的是缩放后的，滚动量要按那一层自己的缩放换算回去。
  const reveal = control => {
    const restore = [];
    for (let node = control.parentElement; node && node !== document.body; node = node.parentElement) {
      const { overflowX, overflowY } = styleOf(node);
      if (!/^(auto|scroll)$/.test(overflowX) && !/^(auto|scroll)$/.test(overflowY)) continue;
      const area = rectOf(node), box = rectOf(control), scale = node.offsetWidth ? area.width / node.offsetWidth : 1;
      const top = box.top < area.top ? node.scrollTop - (area.top - box.top) / scale : box.bottom > area.bottom ? node.scrollTop + (box.bottom - area.bottom) / scale : node.scrollTop;
      const left = box.left < area.left ? node.scrollLeft - (area.left - box.left) / scale : box.right > area.right ? node.scrollLeft + (box.right - area.right) / scale : node.scrollLeft;
      if (top === node.scrollTop && left === node.scrollLeft) continue;
      restore.push({ node, top: node.scrollTop, left: node.scrollLeft });
      node.scrollTop = top; node.scrollLeft = left;
    }
    return restore;
  };
  const putBack = restore => { for (const { node, top, left } of restore) { node.scrollTop = top; node.scrollLeft = left; } };
  for (const control of controls) {
    if (layer && !layer.contains(control)) continue;
    if (!seen(control)) continue;
    const restore = reveal(control);
    const part = seen(control);
    // 点在自己的 label 上也算点到了它。
    const label = control.labels?.[0];
    const hit = part ? document.elementFromPoint((part.left + part.right) / 2, (part.top + part.bottom) / 2) : null;
    putBack(restore);
    if (hit && hit !== control && !control.contains(hit) && !(label && label.contains(hit))) defects.push({ kind: 'covered control', detail: `${describe(control)} is under ${describe(hit)}` });
  }

  const stage = document.querySelector('.book-stage');
  if (stage) {
    if (stage.dataset.bookClosed === 'false' && !document.querySelector('#main-content')?.innerText.trim()) defects.push({ kind: 'empty page', detail: `page "${stage.dataset.bookPage}" is open and empty` });
    const book = rectOf(stage);
    for (const control of controls) {
      if (!stage.contains(control)) continue;
      let scrollable = false;
      for (let node = control.parentElement; node && node !== stage; node = node.parentElement) {
        const { overflowX, overflowY } = styleOf(node);
        if (/^(auto|scroll)$/.test(overflowX) || /^(auto|scroll)$/.test(overflowY)) { scrollable = true; break; }
      }
      // 翻到后头一栏的东西整个被裁在视野外，人看不见也点不到，不算伸出本子；算的是露出来的那一块。
      const box = scrollable ? null : seen(control);
      if (!box) continue;
      const outside = { left: book.left - box.left, top: book.top - box.top, right: box.right - book.right, bottom: box.bottom - book.bottom };
      const side = Object.keys(outside).find(side => outside[side] > 2);
      if (side) defects.push({ kind: 'control outside the book', detail: `${describe(control)} leaves the book by ${Math.round(outside[side])}px on the ${side}` });
    }
  }

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const element = node.parentElement;
    if (!element || /^(script|style|noscript|template)$/i.test(element.tagName) || !painted(element) || (!rectOf(element).width && !rectOf(element).height)) continue;
    if (node.data.includes('${')) defects.push({ kind: 'untranslated placeholder', detail: `${describe(element)} shows "${node.data.trim().slice(0, 40)}"` });
    if (!node.data.trim() || parked(element)) continue;
    range.selectNodeContents(node);
    for (const line of range.getClientRects()) {
      if (!line.width && !line.height) continue;
      for (const [axis, cut] of [['x', cutBy(element, 'x')], ['y', cutBy(element, 'y')]]) {
        if (!cut) continue;
        const area = rectOf(cut);
        // 只看露出来一半、另一半被切掉的那种；整个在框外的（比如翻过去的那几栏）、或者框本身小到看不见的，不算。
        if (area.width < 2 || area.height < 2 || line.right <= area.left || line.left >= area.right || line.bottom <= area.top || line.top >= area.bottom) continue;
        const over = axis === 'x' ? Math.max(area.left - line.left, line.right - area.right) : Math.max(area.top - line.top, line.bottom - area.bottom);
        if (over <= 2) continue;
        const detail = `"${node.data.trim().slice(0, 24)}" in ${describe(element)} is cut ${Math.round(over)}px past the ${axis === 'x' ? 'side' : 'edge'} of ${describe(cut)}`;
        if (onPurpose(cut)) truncated.push({ detail }); else warnings.push({ kind: 'clipped text', detail });
      }
    }
  }
  for (const input of document.querySelectorAll('input[placeholder], textarea[placeholder]')) if (input.placeholder.includes('${') && painted(input)) defects.push({ kind: 'untranslated placeholder', detail: `${describe(input)} shows "${input.placeholder}"` });

  // 横向能滚的那一层，是谁伸出了它的右边。只算中间没被别的层裁过的（裁过的到不了这一层），位置按这一层的缩放换算回排版像素。
  const stickingOut = element => {
    const box = rectOf(element), scale = element.offsetWidth ? box.width / element.offsetWidth : 1, limit = element.clientLeft + element.clientWidth, found = [];
    const visit = node => {
      if (found.length >= 4) return;
      if (node !== element) {
        const over = (rectOf(node).right - box.left) / scale - limit;
        if (over > 0.5) found.push(`${describe(node)} by ${Math.round(over)}px`);
        if (styleOf(node).overflowX !== 'visible') return;
      }
      for (const child of node.children) visit(child);
    };
    visit(element);
    return found.join(', ') || 'nothing in the tree';
  };
  for (const element of document.querySelectorAll('*')) {
    if (/^(auto|scroll)$/.test(styleOf(element).overflowX) && element.scrollWidth > element.clientWidth + 2) warnings.push({ kind: 'horizontal scroll', detail: `${describe(element)} scrolls sideways (${element.scrollWidth}px wide in ${element.clientWidth}px); sticking out: ${stickingOut(element)}` });
  }
  const page = document.scrollingElement;
  if (page.scrollWidth > page.clientWidth + 2) warnings.push({ kind: 'horizontal scroll', detail: `the page scrolls sideways (${page.scrollWidth}px wide in ${page.clientWidth}px)` });
  const unique = list => [...new Map(list.map(item => [`${item.kind} ${item.detail}`, item])).values()];
  return { defects: unique(defects), warnings: unique(warnings), truncated: unique(truncated), onScreen };
}

async function inspect(page) {
  const found = await page.evaluate(pageFindings);
  if (await page.locator('.book-desk').count()) {
    const { stuck, cornerDraggable } = await dragRegionFindings(page);
    // 被滚出视野的控件（比如命令面板里还没滚出来的条目）本来就点不到，不算卡在拖动区里。
    for (const name of stuck) if (found.onScreen.includes(name)) found.defects.push({ kind: 'control in a drag region', detail: name });
    if (!cornerDraggable) found.defects.push({ kind: 'no desk to drag by', detail: 'the window corner cannot be dragged' });
  }
  return found;
}

// 等这一页上有限的动画走完（合上封面、抽出一张纸、翻页）；一直循环的那几种不算。
async function calm(page) {
  await page.waitForTimeout(250);
  for (let round = 0; round < 3; round += 1) {
    const busy = await page.evaluate(() => Promise.race([
      Promise.all(document.getAnimations().filter(animation => animation.playState === 'running' && animation.effect.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {}))).then(() => false),
      new Promise(resolve => setTimeout(() => resolve(true), 3000)),
    ])).catch(() => false);
    if (!busy) break;
  }
  await page.waitForTimeout(150);
}

const windowName = page => { try { return page === main ? 'main' : new URL(page.url()).pathname; } catch { return 'closed window'; } };
const explain = error => { const [first, ...rest] = String(error?.message ?? error).split('\n').map(line => line.trim().replace(/^-( )?/, '')); return [first.replace(/ Call log:$/, ''), rest.find(line => /waiting for|Expected|Received/.test(line))].filter(Boolean).join(' ').slice(0, 220); };

let counter = 0;
/** 一步：做事，等该出现的东西，截图，查。返回这一步成没成。 */
async function step(id, journey, { page = () => main, when, action, landmark } = {}) {
  const record = { id, journey, status: 'done', screenshot: `${pad(++counter)}-${id}.png`, defects: [], warnings: [], truncated: [] };
  run.steps.push(record);
  if (when && !(await Promise.resolve().then(when).catch(() => false))) { record.status = 'skipped'; return false; }
  if (action) { try { await action(); } catch (error) { record.defects.push({ kind: 'action failed', detail: explain(error) }); } }
  const target = page();
  if (record.defects.length === 0 && landmark) { try { await landmark(); } catch (error) { record.defects.push({ kind: 'landmark not reached', detail: explain(error) }); } }
  if (!target || target.isClosed()) { if (!record.defects.length) record.defects.push({ kind: 'landmark not reached', detail: 'the window closed before it could be checked' }); return false; }
  await calm(target);
  if (counter === 1) await mkdir(shots, { recursive: true });
  await target.screenshot({ path: path.join(shots, record.screenshot), scale: 'css' }).catch(error => { record.screenshot = null; record.defects.push({ kind: 'landmark not reached', detail: `no screenshot: ${explain(error)}` }); });
  try { const found = await inspect(target); Object.assign(record, found, { defects: [...record.defects, ...found.defects], warnings: [...record.warnings, ...found.warnings], truncated: [...record.truncated, ...found.truncated] }); } catch (error) { record.defects.push({ kind: 'landmark not reached', detail: `could not check the page: ${explain(error)}` }); }
  for (const { page: from, kind, detail } of events.splice(0)) record.defects.push({ kind, detail: `${from === target ? '' : `[${windowName(from)}] `}${detail}` });
  return record.defects.length === 0;
}

async function walk() {
  await cp(path.join(studio, '../vault/demo'), path.join(root, 'vault/demo'), { recursive: true, filter: file => !['.runtime', '__pycache__', '.DS_Store'].includes(path.basename(file)) });
  await cp(path.join(studio, '../knowledge-engine'), path.join(root, 'knowledge-engine'), { recursive: true, filter: file => !['.runtime', '__pycache__', '.DS_Store'].includes(path.basename(file)) });
  await writeFile(path.join(root, 'AGENTS.md'), 'Anonymous journey verification workspace.');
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
  // 界面语言存了两处，就像在偏好设置里选过一样：菜单读 locale.json，页面读偏好文件里的 desktop.locale。
  // 这是手记的走查，外观一律选成手记：默认外观下没有书，后面每一步都对不上。
  await writeLocale(profile, flags.locale);
  await writeBookAppearance(profile);
  const env = { ...process.env, THE_WAY_HERE_VAULT: root, THE_WAY_HERE_KNOWLEDGE_BASE: 'demo', TWH_APP_CACHE_ROOT: path.join(root, 'cache') };
  delete env.THE_WAY_HERE_DEV; delete env.THE_WAY_HERE_DESKTOP_TOKEN; delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ args: [path.join(studio, 'apps/desktop'), '--diagnostics', `--user-data-dir=${profile}`], env, timeout: 60000 });
  app.process().stderr.on('data', chunk => { appLog = (appLog + chunk).split('\n').slice(-40).join('\n'); });
  app.on('window', watch);
  main = await app.firstWindow();
  watch(main);
  await main.waitForURL(url => new URL(url).pathname === '/', { timeout: 60000 });
  if (flags.locale === 'en') await reportMissingEnglish(main);
  origin = new URL(main.url()).origin;
  const policy = await main.evaluate(() => fetch('/api/storage/policy').then(response => response.json()));
  if (path.basename(policy.stateRoot) !== createHash('sha256').update(root).digest('hex').slice(0, 16) || path.basename(path.dirname(policy.stateRoot)) !== 'vaults') throw new Error('Unexpected test state location');
  stateRoot = policy.stateRoot;
  if (flags.width || flags.height) {
    const wanted = { ...(flags.width ? { width: Number(flags.width) } : {}), ...(flags.height ? { height: Number(flags.height) } : {}) };
    const size = await app.evaluate(({ BrowserWindow }, wanted) => ({ ...BrowserWindow.getAllWindows()[0].getNormalBounds(), ...wanted }), wanted);
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setBounds(size), size);
    await main.waitForTimeout(400);
  }
  run.window = await main.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  if ((flags.width && run.window.width !== Number(flags.width)) || (flags.height && run.window.height !== Number(flags.height))) throw new Error(`The window is ${run.window.width}x${run.window.height}; it could not be resized to ${flags.width ?? run.window.width}x${flags.height ?? run.window.height}`);

  if (flags['self-test']) return selfTest();
  await firstLaunch();
  await browse();
  await capture();
  await sources();
  await preferences();
  await shelf();
  await entries();
  return true;
}

const menuItem = accelerator => app.evaluate(({ Menu }, accelerator) => {
  const item = Menu.getApplicationMenu().items.flatMap(entry => entry.submenu?.items ?? []).find(item => item.accelerator === accelerator);
  if (!item) throw new Error(`No menu item with ${accelerator}`);
  item.click();
}, accelerator);
const opened = () => app.waitForEvent('window', { timeout: 15000 });
const closeWindow = async page => {
  const closed = page.waitForEvent('close', { timeout: 10000 });
  await app.evaluate(({ BrowserWindow }, url) => BrowserWindow.getAllWindows().find(win => win.webContents.getURL() === url)?.close(), page.url());
  await closed;
};
const stage = () => main.locator('.book-stage');
const pageOf = async () => stage().getAttribute('data-book-page');
const bookOpen = async () => (await stage().getAttribute('data-book-closed')) === 'false';
const bookClosed = async () => (await stage().getAttribute('data-book-closed')) === 'true';
const tab = name => main.locator(`#main-navigation [data-tab="${name}"]`);
const settled = async id => {
  await expect(stage()).toHaveAttribute('data-book-page', id, { timeout: 15000 });
  await main.waitForTimeout(150);
  await expect(main.locator('.turn-sheet, .turn-under')).toHaveCount(0, { timeout: 15000 });
};

async function firstLaunch() {
  const dialog = () => main.locator('.model-onboarding-dialog');
  const bubble = () => main.locator('.cbub');
  // 引导弹窗开着的时候不该同时有小柴的气泡；把弹窗推迟掉之后，第一条提示才来。
  await step('j1-first-screen', 'J1', { landmark: () => expect(dialog()).toBeVisible({ timeout: 20000 }) });
  await step('j1-ask-later', 'J1', { action: () => main.locator('.model-onboarding-close').click(), landmark: () => expect(dialog()).toHaveClass(/is-leaving/) });
  await step('j1-postpone', 'J1', {
    action: async () => { await main.locator('.model-onboarding-never-remind input').check(); await main.locator('.model-onboarding-leave-actions button').last().click(); },
    landmark: async () => { await expect(dialog()).toHaveCount(0); await expect(stage()).toHaveAttribute('data-book-closed', 'true'); await expect(bubble()).toBeVisible(); },
  });
  // 第一页的提示先在这里安静掉，后面的页上它就不会在什么时候冒出来盖住东西；J7 再打开它，把三个链接都走一遍。
  await step('j1-tip-quiet', 'J1', { action: () => bubble().locator('.lk').last().click(), landmark: () => expect(bubble().locator('button')).toHaveCount(0) });
}

async function browse() {
  await step('j2-open-cover', 'J2', { action: () => main.locator('.cover').click(), landmark: () => settled('toc') });
  await step('j2-open-insight', 'J2', { when: bookOpen, action: () => main.locator('#main-content [data-catalog] [data-to="/insights"]').click(), landmark: () => settled('insight') });
  await step('j2-back-to-toc', 'J2', { when: bookOpen, action: () => main.locator('#main-content .top .home').first().click(), landmark: () => settled('toc') });
  for (const name of ['now', 'talks', 'logs', 'know', 'dream']) await step(`j2-tab-${name}`, 'J2', { when: bookOpen, action: () => tab(name).click(), landmark: () => settled(name) });
  await step('j2-ribbon', 'J2', { when: bookOpen, action: () => main.locator('.ribbon').click(), landmark: () => settled('toc') });
  await step('j2-find-in-toc', 'J2', { when: bookOpen, action: async () => { await main.locator('.toc-find input').pressSequentially(flags.locale === 'en' ? 'Hangzhou' : '杭州'); await main.keyboard.press('Enter'); }, landmark: () => settled('search') });
  const found = async () => {
    if (!(await bookOpen()) || (await pageOf()) !== 'search') return false;
    await expect(main.locator('#main-content [data-catalog] [role="status"]')).toHaveCount(0, { timeout: 5000 }).catch(() => {});
    return (await main.locator('#main-content [data-catalog] [data-to]').count()) > 0;
  };
  await step('j2-open-find', 'J2', { when: found, action: () => main.locator('#main-content [data-catalog] [data-to]').first().click(), landmark: async () => {
    await expect(stage()).toHaveAttribute('data-book-page', /^(read|log)$/);
    await main.waitForTimeout(150);
    await expect(main.locator('.turn-sheet, .turn-under')).toHaveCount(0);
  } });
  await step('j2-back-from-find', 'J2', { when: async () => (await bookOpen()) && /^(read|log)$/.test(await pageOf()), action: () => main.locator('#main-content .top .home').last().click(), landmark: () => settled(/^(know|logs)$/) });
}

async function capture() {
  let popup, settings;
  const popupReady = async () => Boolean(popup) && !popup.isClosed();
  const editor = () => popup.locator('textarea').first();
  const type = text => editor().pressSequentially(text);
  await step('j3-open-capture', 'J3', {
    page: () => popup,
    action: async () => { const window = opened(); await menuItem('CmdOrCtrl+N'); popup = await window; },
    landmark: () => expect(popup.locator('.life-record-capture')).toBeVisible(),
  });
  await step('j3-capture-write', 'J3', { page: () => popup, when: popupReady, action: () => type('出去走了走，风很大，但心里很静。'), landmark: () => expect(popup.locator('form button[type=submit]')).toBeEnabled() });
  await step('j3-capture-park', 'J3', { page: () => popup, when: async () => (await popupReady()) && (await popup.locator('.capture-stash').count()) > 0, action: () => popup.locator('.capture-stash').first().click(), landmark: () => expect(editor()).toHaveValue('') });
  await step('j3-capture-photos', 'J3', { page: () => popup, when: async () => (await popupReady()) && (await popup.locator('[role=tab]').count()) > 1, action: () => popup.locator('[role=tab]').nth(1).click(), landmark: () => expect(popup.locator('.photo-library-search')).toBeVisible() });
  await step('j3-capture-write-again', 'J3', { page: () => popup, when: popupReady, action: async () => { await popup.locator('[role=tab]').nth(0).click(); await type('再写一句，用来看保存原文。'); }, landmark: () => expect(editor()).toHaveValue(/保存原文/) });
  const sheet = () => popup.locator('.sbd.show [role=dialog]');
  const sheetOpen = async () => (await popupReady()) && (await sheet().count()) > 0;
  await step('j3-capture-history', 'J3', { page: () => popup, when: popupReady, action: () => popup.locator('.capture-history-trigger').click(), landmark: () => expect(sheet()).toBeVisible() });
  await step('j3-capture-history-close', 'J3', { page: () => popup, when: sheetOpen, action: () => popup.locator('.sbd.show .sps-close').click(), landmark: () => expect(sheet()).toHaveCount(0) });
  await step('j3-capture-folder', 'J3', { page: () => popup, when: popupReady, action: () => popup.locator('.capture-destination').first().click(), landmark: () => expect(sheet()).toBeVisible() });
  await step('j3-capture-folder-cancel', 'J3', { page: () => popup, when: sheetOpen, action: () => popup.keyboard.press('Escape'), landmark: () => expect(sheet()).toHaveCount(0) });
  await step('j3-capture-keep-original', 'J3', { page: () => popup, when: async () => (await popupReady()) && (await popup.locator('.capture-stash').count()) > 1, action: () => popup.locator('.capture-stash').last().click(), landmark: () => expect(popup.locator('.capture-saved')).toBeVisible() });
  // 没配模型也点一下最想点的那个按钮：它该好好说话（说清楚为什么不行，或者带去配置），不该把人扔在原地。
  const submit = () => popup.locator('form button[type=submit]');
  await step('j3-capture-write-to-organize', 'J3', { page: () => popup, when: popupReady, action: () => type('这段用来试整理成日记。'), landmark: () => expect(submit()).toBeEnabled() });
  await step('j3-capture-organize', 'J3', { page: () => popup, when: async () => (await popupReady()) && (await submit().isEnabled()), action: () => submit().click(), landmark: () => expect(popup.locator('.capture-error, .model-onboarding-dialog').first()).toBeVisible() });
  await step('j3-capture-settings', 'J3', {
    page: () => settings,
    when: popupReady,
    action: async () => { const window = opened(); await popup.locator('.capture-trust button').click(); settings = await window; },
    landmark: () => expect(settings.locator('.sps-sheet')).toBeVisible(),
  });
  await step('j3-settings-close', 'J3', { when: () => !settings.isClosed(), action: () => closeWindow(settings), landmark: async () => { if (!settings.isClosed()) throw new Error('the settings window is still open'); } });
  await step('j3-capture-close', 'J3', { when: popupReady, action: () => closeWindow(popup), landmark: async () => { if (!popup.isClosed()) throw new Error('the capture window is still open'); } });

  const note = () => main.locator('#main-content textarea.ruled');
  const chips = () => main.locator('#main-content .tl .chip');
  const status = () => main.locator('#main-content .dl [role=status]');
  await step('j3-now-tab', 'J3', { when: bookOpen, action: () => tab('now').click(), landmark: () => settled('now') });
  await step('j3-now-write', 'J3', { when: bookOpen, action: () => note().pressSequentially('此刻随手记下的两三句话，用来看暂存。'), landmark: () => expect(chips().nth(1)).toBeEnabled() });
  await step('j3-now-park', 'J3', { when: async () => (await bookOpen()) && (await chips().count()) > 1, action: () => chips().nth(1).click(), landmark: async () => { await expect(note()).toHaveValue(''); await expect(status()).not.toHaveText(''); } });
  await step('j3-now-write-again', 'J3', { when: bookOpen, action: () => note().pressSequentially('再写一句，用来看只存原文。'), landmark: () => expect(chips().nth(2)).toBeEnabled() });
  await step('j3-now-keep-original', 'J3', { when: async () => (await bookOpen()) && (await chips().count()) > 2, action: () => chips().nth(2).click(), landmark: () => expect(main.locator('#main-content .dl .lk')).toBeVisible() });
}

async function sources() {
  await step('j4-records', 'J4', { when: bookOpen, action: () => tab('logs').click(), landmark: () => settled('logs') });
  await step('j4-record', 'J4', { when: async () => (await bookOpen()) && (await main.locator('#main-content .idx button[data-record]').count()) > 0, action: () => main.locator('#main-content .idx button[data-record]').first().click(), landmark: () => settled('log') });
  await step('j4-record-back', 'J4', { when: async () => (await bookOpen()) && (await pageOf()) === 'log', action: () => main.locator('#main-content .top .home').last().click(), landmark: () => settled('logs') });
  const modal = () => main.locator('.import-modal');
  await step('j4-import', 'J4', { when: async () => (await bookOpen()) && (await pageOf()) === 'logs', action: () => main.locator('#main-content a[href="/sources/files?import=true"]').click(), landmark: () => expect(modal()).toBeVisible() });
  await step('j4-import-cancel', 'J4', { when: async () => (await modal().count()) > 0, action: () => modal().locator('header button').click(), landmark: () => expect(modal()).toHaveCount(0) });
  await step('j4-files-back', 'J4', { when: async () => (await bookOpen()) && (await pageOf()) === 'files', action: () => main.locator('#main-content .top .home').last().click(), landmark: () => settled('logs') });
}

async function preferences() {
  const pane = () => main.locator('.sbd.show');
  const tabs = () => pane().locator('.stabs [role=tab]');
  const opened = async () => (await tabs().count()) > 1;
  // 页签按名字找，不按位置：中间插进过「外观」和「存储」，按位置点会点错。英文走查时名字是英文。
  const settingsTab = name => tabs().filter({ hasText: name });
  await step('j5-open-settings', 'J5', { when: bookOpen, action: () => main.locator('.ltabs .gear').click(), landmark: () => expect(pane().locator('.sps-sheet')).toBeVisible() });
  // 外观这一步只翻到那一页看一眼，不选：选了整本手记就换成默认外观，后面的步骤都没了。
  await step('j5-settings-appearance', 'J5', { when: opened, action: () => settingsTab(/外观|Appearance/).click(), landmark: () => expect(pane().locator('[data-appearance-choices]')).toBeVisible() });
  await step('j5-settings-storage', 'J5', { when: opened, action: () => settingsTab(/存储|Storage/).click(), landmark: () => expect(pane().locator('[aria-labelledby="storage-heading"]')).toBeVisible() });
  await step('j5-settings-ai', 'J5', { when: opened, action: () => settingsTab(/AI/).click(), landmark: () => expect(pane().locator('.preferences-ai')).toBeVisible() });
  await step('j5-settings-general', 'J5', { when: opened, action: () => settingsTab(/通用|General/).click(), landmark: () => expect(pane().locator('[aria-labelledby="language-heading"]')).toBeVisible() });
  await step('j5-close-settings', 'J5', { when: async () => (await pane().count()) > 0, action: () => pane().locator('.sps-close').click(), landmark: () => expect(pane()).toHaveCount(0) });
}

async function shelf() {
  await step('j6-close-book', 'J6', { when: bookOpen, action: () => main.locator('button.shut').click(), landmark: () => expect(stage()).toHaveAttribute('data-book-closed', 'true') });
  await step('j6-add-notebook', 'J6', { when: bookClosed, action: () => main.locator('.shelf .bk.add').click(), landmark: () => expect(main.locator('.kb-dialog')).toBeVisible() });
  await step('j6-cancel-notebook', 'J6', { when: async () => (await main.locator('.kb-dialog').count()) > 0, action: () => main.locator('.kb-dialog footer .secondary-action').first().click(), landmark: () => expect(main.locator('.kb-dialog')).toHaveCount(0) });
  await step('j6-reopen-cover', 'J6', { when: bookClosed, action: () => main.locator('.cover').click(), landmark: () => expect(stage()).toHaveAttribute('data-book-closed', 'false') });
}

async function entries() {
  const palette = () => main.locator('.command-palette');
  await step('j7-command-palette', 'J7', { action: () => menuItem('CmdOrCtrl+K'), landmark: () => expect(palette()).toBeVisible() });
  await step('j7-palette-escape', 'J7', { when: async () => (await palette().count()) > 0, action: () => main.keyboard.press('Escape'), landmark: () => expect(palette()).toHaveCount(0) });
  let chat;
  await step('j7-go-deeper', 'J7', {
    page: () => chat,
    action: async () => { const window = opened(); await menuItem('CmdOrCtrl+Shift+F'); chat = await window; },
    landmark: () => expect(chat.locator('.conversation-window')).toBeVisible(),
  });
  await step('j7-close-chat', 'J7', { when: () => !chat.isClosed(), action: () => closeWindow(chat), landmark: async () => { if (!chat.isClosed()) throw new Error('the chat window is still open'); } });

  // 提示一次只在一张纸上说一回，隔两分钟才说下一回；要把它三个链接都走一遍，得像重新打开应用那样再进来。
  const pane = () => main.locator('.sbd.show');
  const bubble = () => main.locator('.cbub');
  const relaunch = async () => { await main.reload(); await expect(bubble()).toBeVisible({ timeout: 15000 }); };
  await step('j7-tips-on', 'J7', { when: bookOpen, action: async () => { await main.locator('.ltabs .gear').click(); await pane().locator('[role=switch]').nth(1).click(); }, landmark: () => expect(pane().locator('[role=switch]').nth(1)).toHaveAttribute('aria-checked', 'true') });
  await step('j7-shut-book', 'J7', { when: async () => (await pane().count()) > 0 && (await bookOpen()), action: async () => { await pane().locator('.sps-close').click(); await main.locator('button.shut').click(); }, landmark: () => expect(stage()).toHaveAttribute('data-book-closed', 'true') });
  await step('j7-relaunch-cover', 'J7', { when: bookClosed, action: relaunch, landmark: () => expect(bubble()).toBeVisible() });
  await step('j7-bubble-close', 'J7', { action: () => bubble().locator('.bx').click(), landmark: () => expect(bubble()).toHaveCount(0) });
  await step('j7-bubble-not-now', 'J7', { action: async () => { await relaunch(); await bubble().locator('.lk').first().click(); }, landmark: () => expect(bubble()).toHaveCount(0) });
  await step('j7-bubble-quiet', 'J7', { action: async () => { await relaunch(); await bubble().locator('.lk').last().click(); }, landmark: () => expect(bubble().locator('button')).toHaveCount(0) });
}

async function selfTest() {
  await expect(main.locator('.model-onboarding-dialog')).toBeVisible({ timeout: 20000 });
  await calm(main);
  events.splice(0);
  await main.evaluate(() => {
    console.error('self-test: console error');
    const drag = document.createElement('div');
    drag.style.cssText = 'position:fixed;inset:0;z-index:2147483647;-webkit-app-region:drag';
    document.querySelector('.book-viewport').appendChild(drag);
    const stage = document.querySelector('.book-stage');
    const outside = document.createElement('button');
    outside.type = 'button'; outside.textContent = 'self-test outside';
    outside.style.cssText = 'position:absolute;left:1230px;top:300px;width:80px;height:30px';
    stage.appendChild(outside);
    const text = document.createElement('p');
    text.textContent = '${self.placeholder}';
    text.style.cssText = 'position:absolute;left:20px;top:700px';
    stage.appendChild(text);
    // 被盖住的控件要埋在最上面那层弹层里面，检查只查弹层里的。
    const sheet = document.querySelector('[aria-modal="true"]');
    const under = document.createElement('button');
    under.type = 'button'; under.textContent = 'self-test under';
    under.style.cssText = 'position:absolute;left:40px;top:60px;width:120px;height:30px';
    sheet.appendChild(under);
    const lid = document.createElement('div');
    lid.style.cssText = 'position:absolute;left:30px;top:50px;width:140px;height:50px;background:rgba(0,0,0,.15)';
    sheet.appendChild(lid);
    return fetch('/api/self-test-missing').then(response => response.status);
  });
  await main.waitForTimeout(400);
  const found = await inspect(main);
  const since = events.splice(0);
  for (const { kind, detail } of [...found.defects, ...found.warnings, ...since]) console.log(`self-test  ${kind}  ${detail}`);
  const faults = [
    ['console error', () => since.some(event => event.kind === 'console error')],
    ['failed request', () => since.some(event => event.kind === 'failed request' && event.detail.includes('/api/self-test-missing'))],
    ['drag region', () => found.defects.some(finding => finding.kind === 'control in a drag region' || finding.kind === 'no desk to drag by')],
    ['control outside the book', () => found.defects.some(finding => finding.kind === 'control outside the book')],
    ['untranslated placeholder', () => found.defects.some(finding => finding.kind === 'untranslated placeholder')],
    ['covered control', () => found.defects.some(finding => finding.kind === 'covered control')],
  ];
  const missed = faults.filter(([, detected]) => !detected()).map(([name]) => name);
  console.log(`self-test: detected ${faults.length - missed.length}/${faults.length}${missed.length ? `; missed: ${missed.join(', ')}` : ''}`);
  return missed.length === 0;
}

let failure, passed = true;
try { passed = await walk(); } catch (error) { failure = error; }
const leftover = await cleanup();
const defects = run.steps.flatMap(record => record.defects), warnings = run.steps.flatMap(record => record.warnings);
if (run.steps.length) {
  const unique = list => [...new Map(list.map(item => [`${item.kind} ${item.detail}`, item])).values()];
  await mkdir(shots, { recursive: true });
  await writeFile(path.join(shots, 'index.json'), JSON.stringify({ ...run, defects: defects.length, warnings: warnings.length, distinct: { defects: unique(defects), warnings: unique(warnings) }, steps: run.steps, appLog }, null, 2));
  // 一步一行，同一种毛病在几步里都出现就数几次；去重后的名单在 index.json 的 distinct 里。
  for (const record of run.steps) for (const { kind, detail } of [...record.defects, ...record.warnings]) console.log(`${record.id}  ${kind}  ${detail}`);
  console.log(`journey: defects=${defects.length} warnings=${warnings.length} steps=${run.steps.filter(record => record.status === 'done').length} skipped=${run.steps.filter(record => record.status === 'skipped').length} screenshots=${shots}`);
}
process.exitCode = failure || defects.length || leftover.length || !passed ? 1 : 0;
if (failure) console.error(`journey aborted: ${explain(failure)}`);
if (leftover.length) console.error(leftover.join('\n'));
