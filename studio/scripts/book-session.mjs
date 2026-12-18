import { _electron as electron, expect } from '@playwright/test';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

// 给验收脚本起一份隔离的桌面应用：真实构建、匿名演示库的副本、临时数据目录，用完 close()。
// 演示库和 knowledge-engine 拷到临时目录里再跑，运行记录和快照只落在那里，不碰检出自带的 vault/ 和真实应用状态。
// 先 pnpm build 和 pnpm desktop:native。
const studio = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const copyable = source => !['.runtime', '__pycache__', '.DS_Store'].includes(path.basename(source));

/** 界面语言存了两处，就像在偏好设置里选过一样：菜单读 locale.json，页面读偏好文件里的 desktop.locale。 */
export async function writeLocale(profile, locale) {
  if (!locale) return;
  await mkdir(profile, { recursive: true });
  await writeFile(path.join(profile, 'locale.json'), JSON.stringify({ locale }));
  await writeFile(path.join(profile, 'user-preferences.json'), JSON.stringify({ version: 1, values: { 'global:desktop.locale': { value: locale, updatedAt: new Date().toISOString(), source: 'user' } } }));
}

/** 手记的走查都在手记外观下跑。外观是应用级偏好，应用启动前写进这份临时偏好文件；语言那份已经写过就并进去。 */
export async function writeBookAppearance(profile) {
  const file = path.join(profile, 'user-preferences.json');
  let state = { version: 1, values: {} };
  try { state = JSON.parse(await readFile(file, 'utf8')); } catch { /* 还没有偏好文件。 */ }
  state.values['global:desktop.appearance'] = { value: 'book', updatedAt: new Date().toISOString(), source: 'user' };
  await mkdir(profile, { recursive: true });
  await writeFile(file, JSON.stringify(state));
}

/** 打包后的界面默认不打缺译警告。英文走查打开它：页面自己从 localStorage 读这个开关，写完重载一遍。 */
export async function reportMissingEnglish(main) {
  await main.evaluate(() => localStorage.setItem('twh.i18n.missing', '1'));
  await main.reload();
  await main.waitForURL(url => new URL(url).pathname === '/', { timeout: 60000 });
}

/**
 * 打开一本停在目录页的书。返回 { app, main, origin, stage, tab, settled, close }。
 * seed(root) 在应用启动前往临时工作区里放东西（例如 scripts/dream-fixture.mjs 的一个梦）。
 * close() 关应用、删临时目录，返回没退干净的进程号。
 */
export async function openBook({ locale, width, height, seed } = {}) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'twh-book-')));
  const profile = path.join(root, 'profile');
  let app, stateRoot;
  const close = async () => {
    const pids = app ? await app.evaluate(({ app }) => app.getAppMetrics().map(item => item.pid)).catch(() => []) : [];
    await app?.close().catch(() => {});
    const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const deadline = Date.now() + 5000;
    while (pids.some(alive) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
    if (stateRoot) await rm(stateRoot, { recursive: true, force: true });
    await rm(root, { recursive: true, force: true });
    return pids.filter(alive);
  };
  try {
    await cp(path.join(studio, '../vault/demo'), path.join(root, 'vault/demo'), { recursive: true, filter: copyable });
    await cp(path.join(studio, '../knowledge-engine'), path.join(root, 'knowledge-engine'), { recursive: true, filter: copyable });
    await writeFile(path.join(root, 'AGENTS.md'), 'Anonymous book verification workspace.');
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
    await writeLocale(profile, locale);
    await writeBookAppearance(profile);
    if (seed) await seed(root);
    const env = { ...process.env, THE_WAY_HERE_VAULT: root, THE_WAY_HERE_KNOWLEDGE_BASE: 'demo', TWH_APP_CACHE_ROOT: path.join(root, 'cache') };
    delete env.THE_WAY_HERE_DEV; delete env.THE_WAY_HERE_DESKTOP_TOKEN; delete env.ELECTRON_RUN_AS_NODE;
    app = await electron.launch({ args: [path.join(studio, 'apps/desktop'), '--diagnostics', `--user-data-dir=${profile}`], env, timeout: 60000 });
    const main = await app.firstWindow();
    main.setDefaultTimeout(20000);
    await main.waitForURL(url => new URL(url).pathname === '/', { timeout: 60000 });
    const origin = new URL(main.url()).origin;
    // 状态落在我们自己的临时目录下才继续。
    const policy = await main.evaluate(() => fetch('/api/storage/policy').then(response => response.json()));
    if (path.basename(policy.stateRoot) !== createHash('sha256').update(root).digest('hex').slice(0, 16) || path.basename(path.dirname(policy.stateRoot)) !== 'vaults') throw new Error('Unexpected test state location');
    stateRoot = policy.stateRoot;
    if (locale === 'en') await reportMissingEnglish(main);
    if (width || height) {
      const wanted = { ...(width ? { width } : {}), ...(height ? { height } : {}) };
      const size = await app.evaluate(({ BrowserWindow }, wanted) => ({ ...BrowserWindow.getAllWindows()[0].getNormalBounds(), ...wanted }), wanted);
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setBounds(size), size);
      await main.waitForTimeout(400);
    }
    const stage = () => main.locator('.book-stage');
    const tab = name => main.locator(`#main-navigation [data-tab="${name}"]`);
    // 翻到某一页并等翻页层撤掉。
    const settled = async id => {
      await expect(stage()).toHaveAttribute('data-book-page', id, { timeout: 15000 });
      await main.waitForTimeout(150);
      await expect(main.locator('.turn-sheet, .turn-under')).toHaveCount(0, { timeout: 15000 });
    };
    // 第一次开：把问模型的引导推迟掉（不再提醒），收起小柴的第一条提示，再翻开封面。
    const dialog = () => main.locator('.model-onboarding-dialog');
    await expect(dialog()).toBeVisible({ timeout: 20000 });
    await main.locator('.model-onboarding-close').click();
    await expect(dialog()).toHaveClass(/is-leaving/);
    await main.locator('.model-onboarding-never-remind input').check();
    await main.locator('.model-onboarding-leave-actions button').last().click();
    await expect(dialog()).toHaveCount(0);
    const bubble = () => main.locator('.cbub');
    await expect(bubble()).toBeVisible();
    if (await bubble().locator('.lk').count()) await bubble().locator('.lk').last().click();
    await main.locator('.cover').click();
    await settled('toc');
    return { app, main, origin, stage, tab, settled, close };
  } catch (error) {
    const leftover = await close();
    throw new AggregateError([error, ...leftover.map(pid => new Error(`process ${pid} still running`))], 'openBook failed');
  }
}
