import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 设计稿对照：同一视口下，把设计稿的每一页和实现里的对应页各截一张，并排存成一张图；
 * 再量两边的页面骨架（.in 里面同签名元素的位置和大小，换算成舞台坐标）。
 * 内容本来就不同（设计稿是演示数据），所以这不是像素 diff，看的是骨架对不对得上。
 * 封面、小柴面板、偏好设置这三个状态只截图不量骨架（两边的类名对不上）。
 * 只量不判：差异列出来给人看，退出码永远是 0。
 * 用法：先起好应用和设计稿的静态服务，再
 *   node scripts/verify-book-parity.mjs --mockup http://127.0.0.1:43901/index.html --app http://127.0.0.1:43921
 */
const args = process.argv.slice(2);
const arg = (name, fallback) => { const at = args.indexOf(name); return at < 0 ? fallback : args[at + 1]; };
const mockupUrl = arg('--mockup'), appUrl = arg('--app');
if (!mockupUrl || !appUrl) { console.error('need --mockup <url> and --app <url>'); process.exit(2); }
const studio = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(arg('--out', path.join(studio, '.impeccable/reviews/parity')));
const [width, height] = (arg('--viewport', '1280x800')).split('x').map(Number);
const TOLERANCE = 3, TURN_MS = 1500;

const turnTo = (page, route) => page.evaluate(to => { history.pushState({}, '', to); window.dispatchEvent(new PopStateEvent('popstate')); }, route);
// 设计稿的页面函数是全局的，在它的页面里求值。
const run = source => mockup.evaluate(code => (0, eval)(code), source);
const click = selector => async page => { await page.locator(`#main-content ${selector}`).first().click(); };
// 小柴一直在呼吸，Playwright 等不到它停下，按坐标点。
const clickCentre = async (page, selector) => { const box = await page.locator(selector).first().boundingBox(); await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); };
// [设计稿页面, 实现里的入口路由, 进去之后再点什么]
const pages = [
  ['toc', '/toc'], ['now', '/'], ['talks', '/questions'], ['logs', '/sources'], ['know', '/knowledge'],
  ['insight', '/insights'], ['timeline', '/timeline'], ['letters', '/letters'], ['people', '/relationships'],
  ['dream', '/dreams'], ['dpoints', '/dreams/points'],
  ['talk', '/questions', click('[data-to^="/focus/"]')],
  ['log', '/sources', click('[data-to^="/page/"]')],
  ['ddesc', '/dreams', async page => { await page.locator('#main-content form.ask input').fill('如果当年我选了另一个专业'); await click('form.ask .btn.red')(page); }],
  ['dprep', '/dreams/points', async page => { await click('details.dpt > summary')(page); await click('details.dpt[open] .dact .btn.red')(page); }],
];
// 设计稿里同一页怎么到：一段在它页面里执行的话。
const mockupGo = {
  talk: "S.q=0; go(idx('talk'))", log: "S.e=0; go(idx('log'))",
  ddesc: "go(idx('ddesc'))", dprep: "go(idx('dpoints'))",
};
// [状态名, 设计稿怎么摆到这个状态, 实现怎么摆到这个状态]
const states = [
  ['cover', () => run('closeBook()'), () => app.goto(`${appUrl}/`)],
  ['companion', () => run("openBook(); go(idx('now')); openPal()"), async () => { await app.locator('.cover').click(); await app.waitForTimeout(TURN_MS); await turnTo(app, '/'); await app.waitForTimeout(TURN_MS); await clickCentre(app, 'button.cbot'); }],
  ['settings', () => run('closePal(); openPrefs()'), async () => { await app.keyboard.press('Escape'); await app.waitForTimeout(600); await app.locator('.ltabs .gear').click(); }],
];

function skeleton(root) {
  const stage = root.closest('.book-stage') || root.closest('#stage');
  const stageBox = stage.getBoundingClientRect();
  const scale = new DOMMatrixReadOnly(getComputedStyle(stage).transform).a || 1;
  const seen = new Map(), boxes = {};
  for (const element of root.querySelectorAll('[class]')) {
    if (element.closest('.ovl, .sbd, .notices, .turn-sheet, [hidden], [inert]')) continue;
    const names = [...element.classList].filter(name => !/^(on|is-.*|fade|work|latin)$/.test(name)).sort();
    if (!names.length) continue;
    const signature = `${element.tagName.toLowerCase()}.${names.join('.')}`;
    const nth = seen.get(signature) ?? 0;
    seen.set(signature, nth + 1);
    const box = element.getBoundingClientRect();
    if (!box.width || !box.height) continue;
    boxes[`${signature}#${nth}`] = [box.left - stageBox.left, box.top - stageBox.top, box.width, box.height].map(value => Math.round(value / scale * 10) / 10);
  }
  return boxes;
}
const stageClip = page => page.evaluate(() => {
  const r = (document.querySelector('.book-stage') || document.querySelector('#stage')).getBoundingClientRect();
  return { x: Math.max(0, r.left), y: Math.max(0, r.top), width: Math.min(r.width, innerWidth - Math.max(0, r.left)), height: Math.min(r.height, innerHeight - Math.max(0, r.top)) };
});

await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: 'chrome' }).catch(() => chromium.launch({ headless: true }));
const context = await browser.newContext({ viewport: { width, height } });
// 模型引导第一次进「此刻」会弹出来挡住页面；它有自己的验收，这里当作已经点过「不再提醒我」。
await context.addInitScript(() => { localStorage.setItem("the-way-here.model-onboarding.dismissed", "true"); localStorage.setItem("desktop.appearance", "book"); });
const [mockup, app, sheet] = await Promise.all([context.newPage(), context.newPage(), context.newPage()]);
const report = {};

async function sideBySide(name, leftLabel, rightLabel) {
  const [leftShot, rightShot] = await Promise.all([mockup.screenshot({ clip: await stageClip(mockup) }), app.screenshot({ clip: await stageClip(app) })]);
  const figure = (shot, caption) => `<figure style="margin:0"><img src="data:image/png;base64,${shot.toString('base64')}"><figcaption style="color:#eee;font:14px system-ui;padding:6px 10px">${caption}</figcaption></figure>`;
  await sheet.setContent(`<body style="margin:0;display:flex;gap:16px;background:#1d1a17">${figure(leftShot, leftLabel)}${figure(rightShot, rightLabel)}</body>`);
  await sheet.screenshot({ path: path.join(out, `${name}.png`), fullPage: true });
}

try {
  await mockup.goto(mockupUrl);
  await run('openBook()');
  await app.goto(`${appUrl}/toc`);
  await app.locator('.book-stage[data-book-closed="false"]').waitFor({ timeout: 8000 });

  for (const [id, route, step] of pages) {
    await run(mockupGo[id] ?? `go(idx('${id}'))`);
    await mockup.waitForTimeout(TURN_MS);
    if (id === 'dprep') {
      await mockup.locator('#base summary').first().click().catch(() => undefined);
      await mockup.locator('#base').getByRole('button', { name: '从这里入梦', exact: true }).first().click().catch(() => undefined);
    }
    await turnTo(app, route);
    await app.waitForTimeout(1300);
    if (step) await step(app);
    await Promise.all([mockup.waitForTimeout(TURN_MS), app.waitForTimeout(TURN_MS)]);

    const [leftBoxes, rightBoxes] = [await mockup.locator('#base .in').first().evaluate(skeleton), await app.locator('#main-content .in').last().evaluate(skeleton)];
    const shared = Object.keys(leftBoxes).filter(key => key in rightBoxes);
    const deltas = shared.filter(key => leftBoxes[key].some((value, index) => Math.abs(value - rightBoxes[key][index]) > TOLERANCE))
      .map(key => ({ key, mockup: leftBoxes[key], app: rightBoxes[key] }));
    report[id] = { page: await app.locator('.book-stage').getAttribute('data-book-page'), shared: shared.length, mockup: Object.keys(leftBoxes).length, app: Object.keys(rightBoxes).length, deltas };

    await sideBySide(id, `设计稿 · ${id}`, `实现 · ${route}`);
    console.log(`${id.padEnd(9)} ${String(report[id].page).padEnd(9)} 骨架元素 ${String(shared.length).padStart(3)}（设计稿 ${String(report[id].mockup).padStart(3)}，实现 ${String(report[id].app).padStart(3)}）  偏差>${TOLERANCE}：${String(deltas.length).padStart(2)}${deltas.length ? '  ' + deltas.slice(0, 5).map(item => `${item.key} ${item.mockup.join(',')} → ${item.app.join(',')}`).join(' | ') : ''}`);
  }

  for (const [id, showMockup, showApp] of states) {
    await showMockup();
    await showApp();
    await Promise.all([mockup.waitForTimeout(TURN_MS), app.waitForTimeout(TURN_MS)]);
    await sideBySide(`state-${id}`, `设计稿 · ${id}`, `实现 · ${id}`);
  }
} finally {
  await writeFile(path.join(out, 'report.json'), `${JSON.stringify(report, null, 1)}\n`);
  await browser.close();
  console.log(`并排截图和 report.json 在 ${out}`);
}
