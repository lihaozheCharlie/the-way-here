import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

// 两种外观的对拍：同一份匿名演示库、同一视口，用参照构建和待验构建打开同一批页面，逐个元素比对计算样式、位置和文字。
// 参照是改动之前的构建（默认外观对着 origin/main 的检出，手记外观对着改动前的分支），待验是现在的构建。
// 除了有意改过并登记在放行表里的地方，两边应当逐个元素相同。先在两个检出的 studio/ 里 pnpm build，再
//   node scripts/compare-appearances.mjs --ref <参照 studio 目录> --candidate <待验 studio 目录> --appearance default|book
//        [--locale zh|en] [--routes /,/knowledge] [--only 关键词] [--allow 放行表] [--inject-css 给待验一侧注入的样式，自检用]
//        [--server 两边共用的服务端构建所在的 studio 目录]
// --server：两边起同一份服务端构建（各自仍有独立的工作区），只比 web 这一层。不给的话各用各的服务端；服务端一有差别，
//          对话栏里选中的模型这类跟服务端状态走的文字两边就不一样，每条路由都会报出和界面无关的差异。
// 放行表默认用 scripts/appearance-allow.txt（每行一条正则，# 开头是说明），登记的是核对过的有意差异，改了界面又有新差异时先查清再加。
// 偏好设置那一页两种外观都按需要改过（四个页签），不在默认的页面清单里：它的回归由 verify-appearance-switch.mjs、
// scripts/default/verify-preferences.mjs、verify-preferences.mjs 和单元测试看着；要单独对它时用 --routes /preferences。
// 退出码：没有未登记的差异为 0。差异明细和两边截图在 .impeccable/reviews/appearance/compare/<外观>-<语言>-<时间>/。
const args = process.argv.slice(2);
const arg = (name, fallback) => { const at = args.indexOf(name); return at < 0 ? fallback : args[at + 1]; };
const studio = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ref = arg('--ref'), candidate = arg('--candidate'), appearance = arg('--appearance', 'default');
const sharedServer = arg('--server', '');
const locale = arg('--locale', 'zh');
if (!ref || !candidate || !['default', 'book'].includes(appearance)) { console.error('need --ref <studio> --candidate <studio> --appearance default|book'); process.exit(2); }
const out = path.join(studio, '.impeccable/reviews/appearance/compare', `${appearance}-${locale}-${new Date().toISOString().slice(11, 19).replaceAll(':', '')}`);
const viewport = (arg('--viewport', '1280x800')).split('x').map(Number);

// /preferences 不在清单里，原因见文件头。
const routesByAppearance = {
  default: ['/', '/questions', '/sources', '/sources/materials', '/knowledge', '/insights', '/timeline', '/relationships', '/cards/personal-lines', '/cards/cycles', '/cards/systems', '/letters', '/mental-models', '/search?q=记录', '/predict-self', '/dreams', '/capture', '/privacy', '/conversation', '/page/{page}'],
  book: ['/', '/toc', '/organize', '/questions', '/sources', '/sources/files', '/knowledge', '/insights', '/timeline', '/relationships', '/letters', '/search?q=记录', '/predict-self', '/dreams', '/dreams/points', '/capture', '/privacy', '/conversation', '/page/{page}'],
};
const only = arg('--only', '');
const routes = (arg('--routes') ? arg('--routes').split(',') : routesByAppearance[appearance]).filter(route => route.includes(only));
const allow = (await readFile(arg('--allow', path.join(studio, 'scripts/appearance-allow.txt')), 'utf8').catch(() => '')).split('\n').filter(line => line.trim() && !line.startsWith('#')).map(line => new RegExp(line));
const inject = arg('--inject-css', '');

// 页面里跑：从 body 起按文档顺序记下每个元素的身份、直接文字、位置和一组计算样式。svg、canvas 这类只记外框。
const collect = () => {
  const PROPS = ['color', 'background-color', 'background-image', 'background-size', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-align', 'text-decoration-line', 'text-transform', 'white-space', '-webkit-line-clamp', 'opacity', 'visibility', 'display', 'position', 'top', 'right', 'bottom', 'left', 'inset-inline-start', 'overflow-x', 'overflow-y', 'box-sizing', 'width', 'height', 'min-height', 'max-height', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width', 'border-top-style', 'border-top-color', 'border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius', 'box-shadow', 'text-shadow', 'flex-direction', 'flex-wrap', 'flex-grow', 'flex-shrink', 'flex-basis', 'align-items', 'justify-content', 'gap', 'grid-template-columns', 'grid-template-rows', 'z-index', 'cursor', 'pointer-events', 'transform', 'outline-style', 'object-fit'];
  const opaque = new Set(['svg', 'script', 'style', 'link', 'meta', 'noscript', 'canvas', 'video', 'iframe', 'head']);
  const round = value => Math.round(value * 2) / 2;
  // 构建产物的文件名带哈希、服务端口每次不同，都不是界面的差别。
  const norm = (prop, value) => value.replace(/\/assets\/[^)"'\s]+/g, '/assets/*').replace(/http:\/\/127\.0\.0\.1:\d+/g, 'http://127.0.0.1:<port>');
  const directText = element => [...element.childNodes].filter(node => node.nodeType === 3).map(node => node.textContent).join('').replace(/\s+/g, ' ').trim();
  const records = [];
  const walk = (element, key) => {
    const computed = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    const style = {};
    for (const prop of PROPS) style[prop] = norm(prop, computed.getPropertyValue(prop));
    records.push({ key, opaque: opaque.has(element.tagName.toLowerCase()), text: directText(element), style, box: [box.x, box.y, box.width, box.height].map(round) });
    if (opaque.has(element.tagName.toLowerCase())) return;
    const seen = new Map();
    for (const child of element.children) {
      const base = child.tagName.toLowerCase() + (child.classList.length ? '.' + [...child.classList].sort().join('.') : '');
      const at = seen.get(base) ?? 0;
      seen.set(base, at + 1);
      walk(child, `${key}/${base}[${at}]`);
    }
  };
  walk(document.body, 'body');
  return records;
};

function diff(reference, attempt) {
  const elements = [];
  let structure;
  for (let at = 0; at < Math.max(reference.length, attempt.length); at++) {
    const a = reference[at], b = attempt[at];
    if (!a || !b || a.key !== b.key) { structure ??= { at, ref: a?.key ?? '(none)', candidate: b?.key ?? '(none)' }; continue; }
    const changed = {};
    if (a.text !== b.text) changed.text = [a.text, b.text];
    if (a.box && a.box.join() !== b.box.join()) changed.box = [a.box, b.box];
    for (const prop of Object.keys(a.style)) if (a.style[prop] !== b.style[prop]) changed[prop] = [a.style[prop], b.style[prop]];
    if (Object.keys(changed).length) elements.push({ key: a.key, changed });
  }
  return { structure, elements, count: [reference.length, attempt.length] };
}

// 不看顺序的页面：同一身份（路径去掉序号加文字）的元素归成一组，每组里各个属性的取值排好再比。
function diffUnordered(reference, attempt) {
  const group = records => {
    const groups = new Map();
    for (const { box: _box, ...record } of records) {
      const id = `${record.key.replace(/\[\d+\]/g, '[]')}\t${record.text}`;
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(record);
    }
    return groups;
  };
  const a = group(reference), b = group(attempt);
  const elements = [];
  for (const [id, records] of a) {
    const other = b.get(id) ?? [];
    const changed = {};
    if (records.length !== other.length) changed.count = [records.length, other.length];
    for (const prop of Object.keys(records[0].style)) {
      const left = records.map(record => record.style[prop]).sort().join(' | ');
      const right = other.map(record => record.style[prop]).sort().join(' | ');
      if (left !== right) changed[prop] = [left.slice(0, 300), right.slice(0, 300)];
    }
    if (Object.keys(changed).length) elements.push({ key: records[0].key, changed });
  }
  const extra = [...b.keys()].some(id => !a.has(id));
  return { structure: extra ? { at: -1, ref: '', candidate: 'elements only on the candidate side' } : undefined, elements, count: [reference.length, attempt.length] };
}

const copyable = source => !['.runtime', '__pycache__', '.DS_Store', 'node_modules'].includes(path.basename(source));
async function startServer(serverDir, webDir, vaultSource, engineSource) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'twh-compare-')));
  await cp(vaultSource, path.join(root, 'vault/demo'), { recursive: true, preserveTimestamps: true, filter: copyable });
  await cp(engineSource, path.join(root, 'knowledge-engine'), { recursive: true, preserveTimestamps: true, filter: copyable });
  await writeFile(path.join(root, 'AGENTS.md'), 'Anonymous comparison workspace.');
  await writeFile(path.join(root, 'the-way-here.config.yaml'), `version: 3
defaultKnowledgeBase: demo
paths:
  skills: knowledge-engine/skills
  tools: knowledge-engine/tools
  agentInstructions: AGENTS.md
knowledgeBases:
  demo:
    name: 匿名对拍演示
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
  const env = { ...process.env, THE_WAY_HERE_VAULT: root, THE_WAY_HERE_KNOWLEDGE_BASE: 'demo', THE_WAY_HERE_PORT: '0', THE_WAY_HERE_WEB_ROOT: webDir, TWH_APP_CACHE_ROOT: path.join(root, 'cache'), TWH_TEST_STATE_ROOT: path.join(root, 'state'), TWH_CODEX_COMMAND: path.join(root, 'no-codex') };
  delete env.THE_WAY_HERE_DEV; delete env.THE_WAY_HERE_DESKTOP_TOKEN;
  const server = spawn(process.execPath, [path.join(serverDir, 'apps/server/dist/index.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  // 脚本自己出错退出时也把服务带上，不让它留在后台。
  process.on('exit', () => { if (server.exitCode === null && server.signalCode === null) server.kill('SIGTERM'); });
  let log = '';
  server.stderr.on('data', data => { log += data; });
  const origin = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server did not become ready: ${log}`)), 45000);
    server.once('error', error => { clearTimeout(timer); reject(error); });
    server.once('exit', () => { clearTimeout(timer); reject(new Error(`server exited: ${log}`)); });
    server.stdout.on('data', data => { log += data; const ready = log.match(/TWH_READY (http:\/\/127\.0\.0\.1:\d+)/); if (ready) { clearTimeout(timer); resolve(ready[1]); } });
  }).catch(async (error) => {
    // 没起来也不能把工作区留在临时目录里。
    if (server.exitCode === null && server.signalCode === null) server.kill('SIGKILL');
    await rm(root, { recursive: true, force: true });
    throw error;
  });
  const stop = async () => {
    if (server.exitCode !== null || server.signalCode !== null) return;
    const exited = once(server, 'exit');
    const timer = setTimeout(() => server.kill('SIGKILL'), 5000);
    server.kill('SIGTERM');
    try { await exited; } finally { clearTimeout(timer); }
    await rm(root, { recursive: true, force: true });
  };
  // 两边各自的工作区路径和按工作区算出的状态目录名本来就不一样，比文字前换成占位符。
  const neutral = records => records.map(record => ({ ...record, text: record.text.split(root).join('<workspace>').replace(/vaults[\\/][0-9a-f]{16}/g, 'vaults/<id>') }));
  return { origin, stop, neutral };
}

async function settle(page) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.evaluate(() => document.fonts.ready);
  // 等页面自己的动画走完；一直循环的（呼吸灯一类）等到上限就不管了，两边一样。
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline && await page.evaluate(() => document.getAnimations().some(animation => animation.playState === 'running' && animation.effect?.getComputedTiming().iterations !== Infinity))) await page.waitForTimeout(100);
  await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }' });
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  await page.waitForTimeout(250);
}

// 手记第一次落在封皮上，内容压在封面底下；翻开再比。
async function openBook(page) {
  if (await page.locator('.cover:not(.open)').count()) { await page.locator('.cover').click(); await page.waitForTimeout(1500); }
}

const vaultSource = path.join(studio, '../vault/demo'), engineSource = path.join(studio, '../knowledge-engine');
let browser, reference, attempt, failure;
const summary = [];
try {
  await mkdir(out, { recursive: true });
  reference = await startServer(sharedServer || ref, path.join(ref, 'apps/web/dist'), vaultSource, engineSource);
  attempt = await startServer(sharedServer || candidate, path.join(candidate, 'apps/web/dist'), vaultSource, engineSource);
  const firstPage = await fetch(`${attempt.origin}/api/pages`).then(response => response.json()).then(pages => pages[0]?.id);
  browser = await chromium.launch({ channel: 'chrome' });
  for (const template of routes) {
    const route = template.replace('{page}', firstPage ? firstPage.split('/').map(encodeURIComponent).join('/') : '');
    const snap = async (server, side) => {
      const { origin, neutral } = server;
      const context = await browser.newContext({ viewport: { width: viewport[0], height: viewport[1] }, deviceScaleFactor: 1, locale: locale === 'en' ? 'en-US' : 'zh-CN' });
      await context.addInitScript(({ appearance, locale }) => {
        localStorage.setItem('desktop.appearance', appearance);
        localStorage.setItem('desktop.locale', locale);
        localStorage.setItem('the-way-here.model-onboarding.dismissed', 'true');
      }, { appearance, locale });
      const page = await context.newPage();
      await page.goto(origin + route, { waitUntil: 'domcontentloaded' });
      await settle(page);
      if (appearance === 'book') await openBook(page);
      await settle(page);
      if (side === 'candidate' && inject) await page.addStyleTag({ content: inject });
      const records = neutral(await page.evaluate(collect));
      const name = route.replaceAll('/', '_').replace(/[^\w-]/g, '') || '_';
      await page.screenshot({ path: path.join(out, `${name}.${side}.png`), fullPage: false });
      await context.close();
      return records;
    };
    const a = await snap(reference, 'reference');
    const b = await snap(attempt, 'candidate');
    // 搜索结果同分会换顺序，位置跟着挪；这类页面按组比取值，不看顺序和位置。
    const result = route.startsWith('/search') ? diffUnordered(a, b) : diff(a, b);
    const allowed = [], unallowed = [];
    for (const element of result.elements) {
      const lines = Object.entries(element.changed).map(([prop, [from, to]]) => ({ prop, line: [route, element.key, prop, from, to].join('\t') }));
      (lines.every(item => allow.some(pattern => pattern.test(item.line))) ? allowed : unallowed).push({ ...element, lines });
    }
    await writeFile(path.join(out, `${route.replaceAll('/', '_').replace(/[^\w-]/g, '') || '_'}.diff.json`), JSON.stringify({ route, structure: result.structure, counts: result.count, allowed, unallowed }, null, 1));
    summary.push({ route, elements: a.length, structure: result.structure, differing: unallowed.length, allowed: allowed.length });
    console.log(`${unallowed.length || result.structure ? 'DIFF' : 'same'}  ${route}  elements=${a.length}  differing=${unallowed.length}  allowed=${allowed.length}${result.structure ? `  STRUCTURE at ${result.structure.at}: ${result.structure.ref} vs ${result.structure.candidate}` : ''}`);
    for (const element of unallowed.slice(0, 6)) console.log(`    ${element.key}\n${element.lines.filter(item => item.prop !== 'text' || true).slice(0, 4).map(item => `      ${item.line.split('\t').slice(2).join('  |  ').slice(0, 220)}`).join('\n')}`);
  }
} catch (error) {
  failure = error; console.error(error.message);
} finally {
  await browser?.close().catch(() => {});
  await attempt?.stop().catch(() => {}); await reference?.stop().catch(() => {});
}
console.log(`\n${appearance} / ${locale}: ${summary.length} routes, ${summary.reduce((sum, item) => sum + item.differing, 0)} unallowed differing elements, ${summary.reduce((sum, item) => sum + item.allowed, 0)} allowed. Details in ${out}`);
process.exit(failure ? 2 : summary.some(item => item.differing || item.structure) ? 1 : 0);
