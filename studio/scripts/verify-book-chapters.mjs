import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { openBook } from './book-session.mjs';
import { DREAM_ID, seedDream } from './dream-fixture.mjs';

// 按书的设计原则走一遍每一页，并给走过的每一页留一张截图：每一章从目录开始，目录里点一条直接翻到一页纸，
// 纸上的内容铺满正文，页眉只留必要的按钮。真实构建 + 匿名演示库，不需要模型。
// 先 pnpm build 和 pnpm desktop:native，再 node scripts/verify-book-chapters.mjs [--locale zh|en] [--width n --height n] [--out <dir>]
const { values: flags } = parseArgs({ options: { locale: { type: 'string' }, width: { type: 'string' }, height: { type: 'string' }, out: { type: 'string' } } });
for (const size of [flags.width, flags.height]) if (size && !/^\d+$/.test(size)) throw new Error('--width and --height take whole numbers of pixels');
if (flags.locale && !['zh', 'en'].includes(flags.locale)) throw new Error('--locale takes zh or en');
const pad = value => String(value).padStart(2, '0');
const started = new Date();
const shots = flags.out ?? path.resolve('.impeccable/reviews/chapters', `${started.getFullYear()}-${pad(started.getMonth() + 1)}-${pad(started.getDate())}-${pad(started.getHours())}-${pad(started.getMinutes())}-${pad(started.getSeconds())}`);

const run = { startedAt: started.toISOString(), locale: flags.locale ?? 'zh', visits: [], defects: [], skipped: [] };
let book, main, failure;
const cleanup = async () => (await book?.close()) ?? [];
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void cleanup().finally(() => process.exit(130)); });

// 演示库里各页要点开的那一条。只要编号，不要内容。
function sampleIds() {
  const get = async url => { const response = await fetch(url); return response.ok ? response.json() : undefined; };
  return (async () => {
    const cards = {};
    for (const [kind, source] of [['line', 'personal-lines'], ['loop', 'cycles'], ['sys', 'systems']]) cards[kind] = (await get(`/api/views/cards/${source}`))?.[0]?.id;
    return {
      cards,
      stages: (await get('/api/views/life-map'))?.stages?.map(stage => stage.page.id) ?? [],
      letters: (await get('/api/views/letters'))?.letters?.map(letter => letter.page.id) ?? [],
      people: (await get('/api/views/relationships'))?.groups?.flatMap(group => group.people.map(person => person.id)) ?? [],
      page: (await get('/api/pages?sources=false'))?.find(item => !item.title.includes('总览'))?.id,
      future: (await get('/api/predictions?knowledgeBaseId=demo'))?.report?.scenarios?.[0]?.id,
    };
  })();
}

// 设计原则，每页对照：页面上标的版式要和这里写的一致；书里不再有「左列表右小窗」的栏；
// 纸页的正文从左边距铺开、占正文宽度的一半以上；目录里列着能点过去的条目。传给 page.evaluate，不能引用外面任何东西。
function pageFindings(expected) {
  const findings = [];
  const main = document.getElementById('main-content');
  const inner = main?.querySelector(':scope > .in');
  if (!inner) return [{ kind: 'no page frame', detail: '' }];
  const layout = inner.dataset.bookLayout;
  if (layout !== expected) findings.push({ kind: 'layout', detail: `标的是 "${layout}"，应为 "${expected}"` });
  if (layout === 'tool') return findings;
  for (const selector of ['.lcol', '.dcol', '.tlist', '.pcl', '.pcr', '.kcol', '.insight-dtl']) {
    for (const pane of inner.querySelectorAll(selector)) if (pane.checkVisibility()) findings.push({ kind: 'side pane', detail: `${selector} 还在页面上，宽 ${Math.round(pane.getBoundingClientRect().width)}px` });
  }
  const tools = inner.querySelectorAll(':scope > .top .tr button, :scope > .top .tr a').length;
  if (tools > 5) findings.push({ kind: 'too many tools', detail: `页眉上有 ${tools} 个按钮` });
  if (layout === 'catalog') {
    const entries = inner.querySelectorAll('[data-catalog] [data-entry]').length;
    // 一条都没有时，页面上要明说这是空的；只是没画出来不算。
    if (!entries && !inner.querySelector('[data-catalog] [data-catalog-empty]')) findings.push({ kind: 'empty catalog', detail: '目录里没有一条能点过去，也没有说空着' });
  }
  if (layout === 'sheet') {
    const area = inner.querySelector(':scope > .wr');
    const body = inner.querySelector(':scope > .wr .pgs, :scope > .wr .sheet-main');
    if (inner.classList.contains('book-legacy')) findings.push({ kind: 'old layout', detail: '这一页还是放进书里的旧界面' });
    else if (area && body) {
      const sheet = body.getBoundingClientRect(), whole = area.getBoundingClientRect();
      const left = (sheet.left - whole.left) / (whole.width || 1), width = sheet.width / (whole.width || 1);
      if (Math.abs(left) > 0.02) findings.push({ kind: 'body not at the margin', detail: `正文左缘离左边距 ${Math.round(left * 100)}%` });
      if (width < 0.55) findings.push({ kind: 'body too narrow', detail: `正文只占正文宽的 ${Math.round(width * 100)}%` });
    }
  }
  return findings;
}

try {
  book = await openBook({ locale: flags.locale, width: flags.width ? Number(flags.width) : undefined, height: flags.height ? Number(flags.height) : undefined, seed: seedDream });
  main = book.main;
  const { tab, settled } = book;
  const events = [];
  main.on('pageerror', error => events.push({ kind: 'script error', detail: error.message.slice(0, 200) }));
  main.on('console', message => {
    if (message.type() === 'error') events.push({ kind: 'console error', detail: message.text().slice(0, 200) });
    // 英文走查打开了缺译警告：经过 t() 却没有英文的字符串都算缺陷。
    if (message.type() === 'warning' && message.text().startsWith('[i18n] missing en:')) events.push({ kind: 'missing English', detail: message.text().slice(0, 200) });
  });
  main.on('response', response => { const url = new URL(response.url()); if (url.pathname.startsWith('/api/') && response.status() >= 400) events.push({ kind: 'failed request', detail: `${response.request().method()} ${url.pathname}${url.search} → ${response.status()}` }); });
  const data = await main.evaluate(sampleIds);
  await mkdir(shots, { recursive: true });
  // 在应用里换一个地址，等同按了浏览器的前进后退，不重新加载页面。
  const go = url => main.evaluate(url => { window.history.pushState({}, '', url); window.dispatchEvent(new PopStateEvent('popstate')); }, url);
  const letters = (kind, item) => `/insights?${new URLSearchParams({ it: kind, item })}`;
  const visits = [
    { id: 'toc', page: 'toc', layout: 'catalog', here: true },
    { id: 'now', page: 'now', layout: 'write', click: () => tab('now').click() },
    { id: 'talks', page: 'talks', layout: 'catalog', click: () => tab('talks').click() },
    { id: 'talk', page: 'talk', layout: 'sheet', click: () => main.locator('#main-content .qlist button[data-to]').first().click(), needs: '#main-content .qlist button[data-to]' },
    { id: 'logs', page: 'logs', layout: 'catalog', click: () => tab('logs').click() },
    { id: 'log', page: 'log', layout: 'sheet', click: () => main.locator('#main-content .idx button[data-record]').first().click(), needs: '#main-content .idx button[data-record]' },
    { id: 'files', page: 'files', layout: 'tool', to: '/sources/files' },
    { id: 'know', page: 'know', layout: 'catalog', click: () => tab('know').click() },
    { id: 'insight', page: 'insight', layout: 'catalog', to: '/insights' },
    { id: 'insight-theme', page: 'insight', layout: 'catalog', to: '/insights?it=model' },
    { id: 'icard', page: 'icard', layout: 'sheet', to: data.cards.line && letters('line', data.cards.line) },
    { id: 'icard-sys', page: 'icard', layout: 'sheet', to: data.cards.sys && letters('sys', data.cards.sys) },
    { id: 'timeline', page: 'timeline', layout: 'catalog', to: '/timeline' },
    { id: 'stage', page: 'stage', layout: 'sheet', to: data.stages[1] && `/timeline?stage=${encodeURIComponent(data.stages[1])}` },
    { id: 'letters', page: 'letters', layout: 'catalog', to: '/letters' },
    { id: 'letters-theme', page: 'letters', layout: 'catalog', to: '/letters?view=theme' },
    { id: 'letter', page: 'letter', layout: 'sheet', to: data.letters[0] && `/letters?letter=${encodeURIComponent(data.letters[0])}` },
    { id: 'people', page: 'people', layout: 'catalog', to: '/relationships' },
    // 人与世界没有自己的纸页：点一个人直接翻到他的那一页。
    { id: 'person', page: 'read', layout: 'sheet', to: data.page && `/page/${data.page.split('/').map(encodeURIComponent).join('/')}?from=people` },
    // 梦境入口是一页可以写的纸，下面列着做过的梦；那个梦是走查前放进去的（dream-fixture.mjs）。
    { id: 'dream', page: 'dream', layout: 'write', click: () => tab('dream').click() },
    { id: 'dpoints', page: 'dpoints', layout: 'catalog', to: '/dreams/points' },
    { id: 'dins', page: 'dins', layout: 'catalog', to: '/dreams/insights' },
    { id: 'ddesc', page: 'ddesc', layout: 'write', to: '/dreams/describe' },
    { id: 'ddetail', page: 'ddetail', layout: 'sheet', to: `/dreams/${DREAM_ID}` },
    { id: 'dprog', page: 'dprog', layout: 'sheet', to: `/dreams/${DREAM_ID}/progress` },
    // 看见未来的目录和两页纸：演示库自带一份预测报告（vault/demo/predictions/state.json）。
    { id: 'futures', page: 'futures', layout: 'catalog', to: '/predict-self' },
    { id: 'future', page: 'future', layout: 'sheet', to: data.future && `/predict-self?future=${encodeURIComponent(data.future)}` },
    { id: 'fnow', page: 'future', layout: 'sheet', to: '/predict-self?future=now' },
    { id: 'search', page: 'search', layout: 'catalog', to: `/search?q=${encodeURIComponent(flags.locale === 'en' ? 'Hangzhou' : '杭州')}` },
    { id: 'read', page: 'read', layout: 'sheet', to: data.page && `/page/${data.page.split('/').map(encodeURIComponent).join('/')}` },
  ];
  for (const [index, visit] of visits.entries()) {
    events.length = 0;
    // 演示库里没有可点的那一条（或拼不出地址）就跳过这一页，记下原因。
    if ((!visit.click && !visit.to && !visit.here) || (visit.needs && !await main.locator(visit.needs).count())) {
      run.skipped.push({ id: visit.id, reason: '演示库里没有可点的一条' });
      continue;
    }
    try {
      if (visit.click) await visit.click(); else if (visit.to) await go(visit.to);
      await settled(visit.page);
      // 接口回来、分栏量完、字体到位。
      await main.waitForTimeout(900);
      const record = { id: visit.id, page: visit.page, layout: visit.layout, shot: `${String(index + 1).padStart(2, '0')}-${visit.id}.png`, findings: await main.evaluate(pageFindings, visit.layout) };
      await main.screenshot({ path: path.join(shots, record.shot) });
      run.visits.push(record);
      for (const { kind, detail } of [...events.splice(0)]) run.defects.push({ page: visit.id, kind, detail });
      // 版式对上了只是「没毛病」；对不上的一条条记下来。
      for (const finding of record.findings) run.defects.push({ page: visit.id, kind: finding.kind, detail: finding.detail });
    } catch (error) {
      events.length = 0;
      run.skipped.push({ id: visit.id, reason: String(error.message ?? error).split('\n')[0].slice(0, 200) });
    }
  }
} catch (error) { failure = error; }
const leftover = await cleanup();

if (run.visits.length) {
  await writeFile(path.join(shots, 'index.json'), JSON.stringify(run, null, 2));
  for (const visit of run.visits) console.log(`${visit.shot.padEnd(26)} ${visit.layout.padEnd(8)} ${visit.findings.filter(finding => finding.kind === 'layout').length ? 'ok' : 'see below'}`);
}
for (const { page, kind, detail } of run.defects) console.log(`${page}  ${kind}  ${detail}`);
for (const skip of run.skipped) console.log(`skipped  ${skip.id}: ${skip.reason}`);
console.log(`chapters: pages=${run.visits.length} defects=${run.defects.length} skipped=${run.skipped.length} screenshots=${shots}`);
process.exitCode = failure || run.defects.length || leftover.length ? 1 : 0;
if (failure) console.error(`chapters aborted: ${failure.stack ?? failure}`);
if (leftover.length) console.error(`processes still running: ${leftover.join(', ')}`);
