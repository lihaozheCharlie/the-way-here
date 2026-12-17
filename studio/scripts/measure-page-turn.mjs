import { _electron as electron, expect } from '@playwright/test';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

// 量翻页顺不顺：像平时那样点页签，从点下去到翻页层撤掉，数主线程卡了多久、掉了多少帧、页面多久才转得起来。
// 真实构建 + 匿名演示库，不需要模型。先 pnpm build，再 node scripts/measure-page-turn.mjs [--rounds n] [--budget ms] [--out <json>] [--trace <dir>] [--filmstrip <dir>]
// --budget：翻页途中有一次超过这么多毫秒的卡顿就退出码 1，当回归门用。
// --trace：把第一轮每次翻页的 DevTools trace 存下来，并按主线程上的活分类打印。开着 trace 量的数偏大，只拿来看原因，不作数。
// --filmstrip：把第一轮每次翻页实际上了屏的帧存成 JPEG，报上屏帧的间隔。
// --analyze <trace.json>：只看一份存下来的 trace，不起应用。
const { values: flags } = parseArgs({ options: { rounds: { type: 'string' }, budget: { type: 'string' }, out: { type: 'string' }, trace: { type: 'string' }, filmstrip: { type: 'string' }, analyze: { type: 'string' } } });
const rounds = Number(flags.rounds ?? 3), budget = flags.budget === undefined ? undefined : Number(flags.budget);
if (!Number.isInteger(rounds) || rounds < 1) throw new Error('--rounds takes a whole number of at least 1');
if (budget !== undefined && !(budget > 0)) throw new Error('--budget takes a number of milliseconds');

if (flags.analyze) {
  // 只看一份存下来的 trace：点下去之后头 260ms 里各线程在忙什么，不起应用。
  for (const row of traceThreads(JSON.parse(await readFile(flags.analyze, 'utf8')))) console.log(`${String(row.at).padStart(5)}ms  ${String(row.ms).padStart(4)}ms  ${row.thread.padEnd(24)} ${row.name} ${row.detail}`);
  process.exit(0);
}

const studio = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'twh-turn-')));
const profile = path.join(root, 'profile');
// 一轮从目录开始，五个页签都点一遍，向前向后都有；最后停在梦境，下一轮再点此刻是向后翻。
const cycle = ['dream', 'now', 'talks', 'know', 'logs', 'dream', 'now'];
const settleMs = 700;
let app, main, cdp, stateRoot, failure;
const turns = [];   // { round, from, to, turn, firstFrame, inTurn, afterTurn, frame, nodes, metrics, api }
const cleanup = () => (async () => {
  const pids = app ? await app.evaluate(({ app }) => app.getAppMetrics().map(item => item.pid)).catch(() => []) : [];
  await app?.close().catch(() => {});
  const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const deadline = Date.now() + 5000;
  while (pids.some(alive) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
  if (stateRoot) await rm(stateRoot, { recursive: true, force: true });
  await rm(root, { recursive: true, force: true });
  return pids.filter(alive);
})();
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void cleanup().finally(() => process.exit(130)); });

// 装在页面里的探针：长任务、每一帧的时刻和翻页层此刻转到多少度、点下去和翻页层撤掉的时刻。传给 page.evaluate，不能引用外面任何东西。
function probe() {
  if (window.__turnProbe) return;
  const state = window.__turnProbe = { longtasks: [], frames: [], angles: [], left: [], click: 0, end: 0 };
  new PerformanceObserver(list => { for (const entry of list.getEntries()) state.longtasks.push({ start: entry.startTime, duration: entry.duration }); }).observe({ type: 'longtask' });
  const pages = document.getElementById('main-navigation').parentElement.querySelector('.pages');
  const tick = now => {
    state.frames.push(now);
    const sheet = pages.querySelector('.turn-sheet');
    if (sheet && state.click) {
      const matrix = new DOMMatrixReadOnly(getComputedStyle(sheet).transform);
      state.angles.push([now, Math.abs(Math.atan2(matrix.m13, matrix.m11)) * 180 / Math.PI]);
      // 翻页层不该出现在装订线左边的桌面上：沿着书左边的窄条探几个点，看有没有点到它。
      const binding = pages.getBoundingClientRect().left;
      if ([4, 14, 26, 40].some(x => x < binding && document.elementFromPoint(x, innerHeight / 2)?.closest('.turn-sheet'))) state.left.push(now);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  document.getElementById('main-navigation').addEventListener('click', () => { state.click = performance.now(); state.clickWall = performance.timeOrigin + state.click; performance.mark('turn-click'); }, true);
  let turning = false;
  new MutationObserver(() => {
    if (pages.querySelector('.turn-sheet, .turn-under')) turning = true;
    else if (turning) { turning = false; state.end = performance.now(); performance.mark('turn-end'); }
  }).observe(pages, { childList: true });
}

// 一次翻页的数：途中的长任务、掉帧，翻完之后一小会儿的卡顿，正页的节点数，以及页面转到 10°、90°、170° 各用了多久。读完就清空，下一翻重新记。
function turnReport(after) {
  const s = window.__turnProbe;
  if (!s.click || !s.end) throw new Error('the probe saw no turn');
  const click = s.click, end = s.end;
  const inTurn = s.longtasks.filter(t => t.start < end && t.start + t.duration > click).map(t => ({ at: Math.round(t.start - click), ms: Math.round(t.duration) }));
  const afterTurn = s.longtasks.filter(t => t.start >= end && t.start <= end + after).map(t => ({ at: Math.round(t.start - end), ms: Math.round(t.duration) }));
  const frames = s.frames.filter(f => f >= click && f <= end + after);
  const gaps = frames.slice(1).map((f, i) => ({ at: frames[i] - click, ms: f - frames[i] }));
  const sorted = gaps.map(gap => gap.ms).sort((a, b) => a - b);
  const during = gaps.filter(gap => gap.at < end - click).map(gap => gap.ms);
  // 向前翻从 0° 转到立起来，向后翻从立起来转回 0°：记转到 10°、45°、80° 各用了多久，向后翻按「转过了它」算。
  const backward = (s.angles[0]?.[1] ?? 0) > 45;
  const passed = degree => { const hit = backward ? s.angles.find(([, angle]) => angle <= degree) : s.angles.find(([, angle]) => angle >= degree); return Math.round((hit?.[0] ?? end) - click); };
  const report = {
    turn: Math.round(end - click), firstFrame: Math.round(frames[0] - click), inTurn, afterTurn,
    worstTurn: Math.max(0, ...inTurn.map(t => t.ms)),
    frame: { median: +(sorted[Math.floor(sorted.length / 2)] ?? 0).toFixed(1), max: Math.round(Math.max(0, ...during)), over25: during.filter(ms => ms > 25).length, over50: during.filter(ms => ms > 50).length, over100: during.filter(ms => ms > 100).length },
    angle: { backward, at10: passed(10), at45: passed(45), at80: passed(80), samples: s.angles.length },
    // 翻页层在装订线左边被点到的帧数，以及最后一次是点下去之后多久。
    left: { frames: s.left.length, until: s.left.length ? Math.round(s.left.at(-1) - click) : 0 },
    nodes: document.getElementById('main-content').querySelectorAll('*').length,
  };
  s.longtasks = []; s.frames = []; s.angles = []; s.left = []; s.click = 0; s.end = 0;
  return report;
}

const metricNames = ['TaskDuration', 'ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration', 'LayoutCount', 'RecalcStyleCount'];
const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.filter(item => metricNames.includes(item.name)).map(item => [item.name, item.value]));

// 主线程上的活按类归拢：脚本、样式、排版、绘制、回收，其余各算各的。
const kinds = [
  ['script', /^(Function Call|Timer Fired|Event Dispatch|FireAnimationFrame|FireIdleCallback|RunMicrotasks|v8\.compile|EvaluateScript|CompileScript|v8\.compileModule|ProfileCall)$/],
  ['style', /^(UpdateLayoutTree|ScheduleStyleRecalculation)$/],
  ['layout', /^(Layout|LayoutInvalidation|IntersectionObserverController|HitTest)$/],
  ['paint', /^(Paint|PrePaint|Layerize|Commit|PaintImage|UpdateLayer|Decode.*Image|ImageDecode|ResourceSend|DemoteImages)$/],
  ['html', /^ParseHTML$/],
  ['gc', /^(MajorGC|MinorGC|GCEvent|BlinkGC|V8\..*GC.*)$/],
];
const kindOf = name => kinds.find(([, pattern]) => pattern.test(name))?.[0] ?? 'other';

// DevTools trace 里渲染进程主线程的任务，按耗时排，每条写明里面各类活占多少。
function mainThreadTasks(trace) {
  const all = trace.traceEvents ?? trace;
  const main = all.find(event => event.name === 'thread_name' && event.args?.name === 'CrRendererMain');
  const events = all.filter(event => event.pid === main.pid && event.tid === main.tid && event.ph === 'X');
  const origin = Math.min(...events.map(event => event.ts));
  const tasks = events.filter(event => event.name === 'RunTask');
  const inside = tasks.map(task => events.filter(event => event !== task && event.ts >= task.ts && event.ts + event.dur <= task.ts + task.dur));
  return { origin, tasks: tasks.map((task, index) => {
    const byKind = {};
    for (const event of inside[index]) byKind[kindOf(event.name)] = (byKind[kindOf(event.name)] ?? 0) + event.dur / 1000;
    return { at: Math.round((task.ts - origin) / 1000), ms: Math.round(task.dur / 1000), byKind, top: inside[index].filter(event => event.dur > 4000).sort((a, b) => b.dur - a.dur).slice(0, 5).map(event => `${event.name} ${Math.round(event.dur / 1000)}`) };
  }).sort((a, b) => b.ms - a.ms) };
}

// 点下去之后头一段（默认 260ms）里，渲染进程各个线程上 3ms 以上的活，按开始时刻排。上屏的帧是在哪一刻断的，要看这里。
function traceThreads(trace, windowMs = 260) {
  const events = trace.traceEvents ?? trace;
  const click = events.find(event => event.name === 'turn-click');
  if (!click) throw new Error('the trace has no turn-click mark');
  const names = new Map(events.filter(event => event.name === 'thread_name').map(event => [`${event.pid}:${event.tid}`, event.args.name]));
  const rows = events.filter(event => event.pid === click.pid && event.ph === 'X' && event.dur >= 3000 && event.ts >= click.ts - 2000 && event.ts <= click.ts + windowMs * 1000)
    .map(event => ({ thread: names.get(`${event.pid}:${event.tid}`) ?? `${event.pid}:${event.tid}`, at: Math.round((event.ts - click.ts) / 1000), ms: Math.round(event.dur / 1000), name: event.name, detail: event.args?.data?. functionName ?? event.args?.srcFile ? `${event.args.data.functionName ?? ''} ${event.args.srcFile ?? ''}:${event.args.srcLine ?? ''}` : '' }))
    .sort((a, b) => a.at - b.at || b.ms - a.ms);
  return rows;
}

if (flags.analyze) {
  // 只看一份存下来的 trace：点下去之后头 260ms 里各线程在忙什么。
  for (const row of traceThreads(JSON.parse(await readFile(flags.analyze, 'utf8')))) console.log(`${String(row.at).padStart(5)}ms  ${String(row.ms).padStart(4)}ms  ${row.thread.padEnd(24)} ${row.name} ${row.detail}`);
  process.exit(0);
}

// 把屏幕上实际出现的每一帧存下来。合成线程卡住时主线程照样每帧回调，上面的数看不出来，只有上屏的时刻说了算。
// 返回的函数在翻完后调用，交进点下去的墙上时刻；它存下 JPEG，报上屏的帧数和最大的两帧间隔（只算翻页途中的）。
async function filmTurn(dir) {
  await mkdir(dir, { recursive: true });
  const frames = [];
  const collect = ({ data, metadata, sessionId }) => { frames.push({ data, at: metadata.timestamp * 1000 }); void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {}); };
  cdp.on('Page.screencastFrame', collect);
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 70 });
  return async clickWall => {
    await cdp.send('Page.stopScreencast');
    cdp.off('Page.screencastFrame', collect);
    const shown = frames.filter(frame => frame.at >= clickWall - 30);
    for (const [index, frame] of shown.entries()) await writeFile(path.join(dir, `${String(index).padStart(3, '0')}-${Math.round(frame.at - clickWall)}ms.jpg`), Buffer.from(frame.data, 'base64'));
    return turnMs => {
      const during = shown.filter(frame => frame.at <= clickWall + turnMs).map(frame => frame.at);
      const gaps = during.slice(1).map((at, index) => at - during[index]);
      return { frames: during.length, maxGap: Math.round(Math.max(0, ...gaps)), over25: gaps.filter(ms => ms > 25).length, over50: gaps.filter(ms => ms > 50).length };
    };
  };
}

async function traceTurn(prefix) {
  const chunks = [];
  const collect = ({ value }) => chunks.push(...value);
  cdp.on('Tracing.dataCollected', collect);
  await cdp.send('Tracing.start', { traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.stack', 'blink.user_timing', 'v8.execute', 'blink', 'cc'], recordMode: 'recordUntilFull' }, transferMode: 'ReportEvents' });
  const done = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve));
  return async () => {
    await cdp.send('Tracing.end');
    await done;
    cdp.off('Tracing.dataCollected', collect);
    const trace = { traceEvents: chunks };
    await writeFile(`${prefix}.json`, JSON.stringify(trace));
    const tasks = mainThreadTasks(trace);
    await writeFile(`${prefix}.tasks.txt`, tasks.tasks.slice(0, 40).map(task => `${String(task.at).padStart(5)}ms  ${String(task.ms).padStart(5)}ms  ${JSON.stringify(task.byKind)}  ${task.top.join(' | ')}`).join('\n') + '\n');
    const threads = traceThreads(trace);
    await writeFile(`${prefix}.threads.txt`, threads.map(row => `${String(row.at).padStart(5)}ms  ${String(row.ms).padStart(4)}ms  ${row.thread.padEnd(24)} ${row.name} ${row.detail}`).join('\n') + '\n');
    return { tasks: tasks.tasks, threads };
  };
}

try {
  await cp(path.join(studio, '../vault/demo'), path.join(root, 'vault/demo'), { recursive: true, filter: file => !['.runtime', '__pycache__', '.DS_Store'].includes(path.basename(file)) });
  await cp(path.join(studio, '../knowledge-engine'), path.join(root, 'knowledge-engine'), { recursive: true, filter: file => !['.runtime', '__pycache__', '.DS_Store'].includes(path.basename(file)) });
  await writeFile(path.join(root, 'AGENTS.md'), 'Anonymous page-turn measurement workspace.');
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
  const env = { ...process.env, THE_WAY_HERE_VAULT: root, THE_WAY_HERE_KNOWLEDGE_BASE: 'demo', TWH_APP_CACHE_ROOT: path.join(root, 'cache') };
  delete env.THE_WAY_HERE_DEV; delete env.THE_WAY_HERE_DESKTOP_TOKEN; delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ args: [path.join(studio, 'apps/desktop'), '--diagnostics', `--user-data-dir=${profile}`], env, timeout: 60000 });
  main = await app.firstWindow();
  main.setDefaultTimeout(20000);
  await main.waitForURL(url => new URL(url).pathname === '/', { timeout: 60000 });
  const policy = await main.evaluate(() => fetch('/api/storage/policy').then(response => response.json()));
  // 状态落在我们自己的临时目录下才继续：这库是副本，运行记录和快照不能写回真实位置。
  if (path.basename(policy.stateRoot) !== createHash('sha256').update(root).digest('hex').slice(0, 16) || path.basename(path.dirname(policy.stateRoot)) !== 'vaults') throw new Error('Unexpected test state location');
  stateRoot = policy.stateRoot;
  cdp = await main.context().newCDPSession(main);
  await cdp.send('Performance.enable');

  const dialog = () => main.locator('.model-onboarding-dialog');
  await expect(dialog()).toBeVisible({ timeout: 20000 });
  await main.locator('.model-onboarding-close').click();
  await expect(dialog()).toHaveClass(/is-leaving/);
  await main.locator('.model-onboarding-never-remind input').check();
  await main.locator('.model-onboarding-leave-actions button').last().click();
  await expect(dialog()).toHaveCount(0);
  const stage = () => main.locator('.book-stage');
  const bubble = () => main.locator('.cbub');
  await expect(bubble()).toBeVisible();
  if (await bubble().locator('.lk').count()) await bubble().locator('.lk').last().click();
  await expect(stage()).toHaveAttribute('data-book-closed', 'true');
  await main.evaluate(probe);
  await main.locator('.cover').click();
  await expect(stage()).toHaveAttribute('data-book-page', 'toc');
  await main.waitForTimeout(1500);

  const api = [];
  main.on('request', request => { const url = new URL(request.url()); if (url.pathname.startsWith('/api/')) api.push(url.pathname + url.search); });
  let previous = 'toc';
  for (let round = 1; round <= rounds; round += 1) {
    for (const name of cycle) {
      await expect(stage()).toHaveAttribute('data-book-page', previous === 'toc' ? 'toc' : previous);
      // 每一翻之前先安静一会儿：上一翻留影子的定时器、接口回来的重排都不算到这一翻头上。
      await main.waitForTimeout(settleMs);
      const before = await metrics();
      api.length = 0;
      const step = turns.length;
      let stop, film;
      if (flags.trace && round === 1) {
        await mkdir(flags.trace, { recursive: true });
        stop = await traceTurn(path.join(flags.trace, `${step}-${previous}-to-${name}`));
      }
      if (flags.filmstrip && round === 1) film = await filmTurn(path.join(flags.filmstrip, `${step}-${previous}-to-${name}`));
      await main.locator(`#main-navigation [data-tab="${name}"]`).click();
      await expect(stage()).toHaveAttribute('data-book-page', name);
      await expect(main.locator('.turn-sheet, .turn-under')).toHaveCount(0, { timeout: 15000 });
      await main.waitForTimeout(settleMs);
      const after = await metrics();
      const clickWall = await main.evaluate(() => window.__turnProbe.clickWall);
      const report = await main.evaluate(turnReport, settleMs);
      const record = { round, from: previous, to: name, ...report, metrics: Object.fromEntries(Object.keys(before).map(key => [key, +(after[key] - before[key]).toFixed(4)])), api: [...api] };
      turns.push(record);
      console.log(`round ${record.round}  ${record.from} → ${record.to}  翻页 ${record.turn}ms  首帧 ${record.firstFrame}ms  转到 10°/45°/80° 用了 ${record.angle.at10}/${record.angle.at45}/${record.angle.at80}ms  途中长任务 ${record.inTurn.map(t => `${t.at}+${t.ms}`).join(' ') || '无'}  掉帧 >50ms ${record.frame.over50}  最大间隔 ${record.frame.max}ms  装订线左边点到翻页层 ${record.left.frames} 帧  节点 ${record.nodes}`);
      if (film) {
        const shown = (await film(clickWall))(report.turn);
        record.shown = shown;
        console.log(`  上屏 ${shown.frames} 帧，最大的两帧间隔 ${shown.maxGap}ms，>50ms ${shown.over50} 次 → ${path.join(flags.filmstrip, `${step}-${previous}-to-${name}`)}`);
      }
      if (stop) {
        const traced = await stop();
        console.log(`  trace: 主线程 ${traced.tasks.length} 个任务，最长 ${traced.tasks[0]?.ms}ms → ${path.join(flags.trace, `${step}-${previous}-to-${name}.threads.txt`)}`);
      }
      previous = name;
    }
  }
} catch (error) { failure = error; }
const leftover = await cleanup();

const median = values => { const sorted = [...values].sort((a, b) => a - b); return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0; };
if (turns.length) {
  // 同一段路（同一个去向、同一个方向）归在一起；第一轮带着第一次取数的开销，后面几轮才是平时翻页的样子。
  const groups = new Map();
  for (const turn of turns.slice(cycle.length)) groups.set(`${turn.from} → ${turn.to}`, [...(groups.get(`${turn.from} → ${turn.to}`) ?? []), turn]);
  console.log(`\n热身之后（第 2 轮起，共 ${Math.max(0, rounds - 1)} 轮）每次翻页的中位数：`);
  for (const [name, list] of groups) {
    console.log(`  ${name.padEnd(12)} 首帧 ${median(list.map(turn => turn.firstFrame))}ms  转到 10°/45°/80° ${median(list.map(turn => turn.angle.at10))}/${median(list.map(turn => turn.angle.at45))}/${median(list.map(turn => turn.angle.at80))}ms  翻完 ${median(list.map(turn => turn.turn))}ms  途中最长卡顿 ${median(list.map(turn => turn.worstTurn))}ms（最差 ${Math.max(...list.map(turn => turn.worstTurn))}）  掉帧 >50ms ${median(list.map(turn => turn.frame.over50))}  最大间隔 ${median(list.map(turn => turn.frame.max))}ms  排版 ${Math.round(median(list.map(turn => turn.metrics.LayoutCount)))} 次 / ${Math.round(median(list.map(turn => turn.metrics.LayoutDuration)) * 1000)}ms  脚本 ${Math.round(median(list.map(turn => turn.metrics.ScriptDuration)) * 1000)}ms`);
  }
  const worst = Math.max(...turns.map(turn => turn.worstTurn));
  const stray = turns.filter(turn => turn.left.frames);
  console.log(`\n全程最长的途中卡顿 ${worst}ms；掉帧（>50ms）最多的一次 ${Math.max(...turns.map(turn => turn.frame.over50))} 帧；翻页层出现在装订线左边的翻页 ${stray.length} 次。`);
  if (stray.length) failure ??= new Error(`the turning page showed up beside the book in ${stray.map(turn => `round ${turn.round} ${turn.from} → ${turn.to}`).join(', ')}`);
  if (budget !== undefined) {
    const over = turns.filter(turn => turn.worstTurn > budget);
    console.log(over.length ? `回归门：${over.length} 次翻页的途中卡顿超过 ${budget}ms。` : `回归门：没有一次翻页的途中卡顿超过 ${budget}ms。`);
    if (over.length) failure ??= new Error(`page turn stalled for over ${budget}ms`);
  }
}
if (flags.out) { await writeFile(flags.out, JSON.stringify({ rounds, budget, turns }, null, 2)); console.log(`写入 ${flags.out}`); }
process.exitCode = failure || leftover.length ? 1 : 0;
if (failure) console.error(`measure-page-turn aborted: ${failure.stack ?? failure}`);
if (leftover.length) console.error(`processes still running: ${leftover.join(', ')}`);
