import { readWindowBounds, rememberWindowBounds } from './window-preferences.mjs';
import { UserPreferences } from './user-preferences.mjs';
import { DesktopRuntime } from './runtime-process.mjs';
import { bundledNodeEnvironment } from './node-runtime-layout.mjs';
import { assetResponse } from './asset-response.mjs';
import { prepareWorkspace, saveWorkspace } from './workspace.mjs';
import { selectedWorkspaceArgument, workspaceRelaunchArguments } from './mobile-workspace.mjs';
import { speechSession } from "./speech.mjs";
import { PhotoLibrary } from './photo-library.mjs';
import { UpdateChecker } from './updates.mjs';
import { createMacInstaller } from './update-installer.mjs';
import { UpdateReadiness } from './update-readiness.mjs';
import { app, BrowserWindow, Menu, Tray, globalShortcut, nativeImage, ipcMain, shell, dialog, Notification, utilityProcess, session, systemPreferences, net, safeStorage, screen } from 'electron';
import { attachSecretService } from './secret-service.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { constants } from 'node:fs';
import { access, mkdir, realpath, readFile, rmdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { localRoute, allowedExternal, trustedSender } from './policy.mjs';
import { isRevealAllowed } from './reveal-path.mjs';
import { sharedLocationDestination } from './shared-location.mjs';
import { icloudSyncStatus, NotInSharedLocationError } from './icloud-sync.mjs';
import { t, getLocale, setLocale, readPersistedLocale, persistLocale, getAppearance, setAppearance } from './locale.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const studio = path.resolve(here, '../../..');
const windows = new Set();
let userPreferences;
let origin, runtimeClient, workspace, worker, tray, speech, quitting = false, speechStarting = false;
let distribution = {};
let updates, updateTimer, updateInterval, installInterval, lastUpdateCheck = 0;
const updateReadiness = new UpdateReadiness();
function checkUpdatesAutomatically() {
  if (!updates || Date.now() - lastUpdateCheck < 15 * 60 * 1000) return;
  lastUpdateCheck = Date.now(); void updates.check();
}
async function showUpdateCheck() {
  const state = await updates.check();
  if (['downloading','ready','installing','download-error','install-error'].includes(state.status)) { openWindow('/preferences', 'settings'); return; }
  const available = state.status === 'available';
  const message = available ? t('发现新版本 ${version}', { version:state.latestVersion }) : state.status === 'current' ? t('当前已是最新版本') : state.status === 'incompatible' ? t('新版需要 macOS ${version} 或更新版本', { version:state.minimumSystemVersion }) : t('暂时无法检查更新，请稍后重试。');
  const result = await dialog.showMessageBox({ type:'info', message, detail:available ? (state.notes?.[getLocale()] || state.notes?.zh || '') + '\n\n' + t('下载完成后将自动重启并安装更新。') : `The Way Here ${state.version}`, buttons:available ? [t('下载更新'),t('稍后')] : [t('好')], cancelId:available ? 1 : 0 });
  if (available && result.response === 0) await updates.download();
}
async function safeToInstallUpdate() {
  try {
    if (speech || speechStarting || !runtimeClient || runtimeClient.closed || runtimeClient.pending.size) return false;
    const response = await runtimeClient.request(new Request(origin + '/api/updates/readiness', { signal:AbortSignal.timeout(5000) }));
    if (!response.ok || (await response.json()).ready !== true) return false;
    if (!await updateReadiness.prepare(windows)) return false;
    const check = await runtimeClient.request(new Request(origin + '/api/updates/readiness', { signal:AbortSignal.timeout(5000) }));
    if (speech || speechStarting || !check.ok || (await check.json()).ready !== true || runtimeClient.pending.size) { updateReadiness.resume(windows); return false; }
    return true;
  } catch { updateReadiness.resume(windows); return false; }
}
const speechRecordings = new WeakMap();
const photoLibraries = new Map();
const photoWatchers = new WeakSet();
function photosFor(sender) {
  if (process.platform !== 'darwin') throw new Error(t('照片库目前仅支持 macOS 桌面应用'));
  if (!photoLibraries.has(sender)) {
    const binary = app.isPackaged ? path.join(process.resourcesPath, 'native/photo-library') : path.join(studio, 'apps/desktop/dist/photo-library');
    const library = new PhotoLibrary(binary);
    photoLibraries.set(sender, library);
    if (!photoWatchers.has(sender)) {
      photoWatchers.add(sender);
      const release = () => { photoLibraries.get(sender)?.close(); photoLibraries.delete(sender); };
      sender.once('destroyed', release);
      sender.on('render-process-gone', release);
      // A full navigation (including switching knowledge bases) does not run
      // React unmount cleanup reliably. Release the old document's access here.
      sender.on('did-start-navigation', details => { if (details.isMainFrame && !details.isSameDocument) release(); });
    }
  }
  return photoLibraries.get(sender);
}
app.setName('The Way Here');
// Keep Chromium storage in the same explicitly selected profile as app state.
app.setPath('sessionData', app.getPath('userData'));
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on('second-instance', () => showMain());
function showMain() {
  checkUpdatesAutomatically();
  const main = [...windows].find((win) => win.kind === 'main');
  if (main) { if (main.isMinimized()) main.restore(); main.show(); main.focus(); }
  else if (origin) openWindow('/', 'main');
}
function command(value) { (BrowserWindow.getFocusedWindow() || [...windows][0])?.webContents.send('desktop:command', value); }
function openWindow(route, kind = 'reader') {
  if (quitting) return;
  route = localRoute(route);
  if (['settings', 'capture'].includes(kind)) { const existing = [...windows].find((win) => win.kind === kind); if (existing) { existing.show(); existing.focus(); return; } }
  const compact = kind === 'capture';
  const book = appearanceOf() === 'book';
  // 手记的随手记窗口默认开到写上字也读得到底下说明的高度（英文的按钮要占三行）；屏幕比它矮时，让到屏幕工作区以内。
  const compactHeight = Math.min(760, screen.getPrimaryDisplay().workArea.height - 24);
  const win = new BrowserWindow({ title: 'The Way Here', width: compact ? 420 : kind === 'settings' ? 800 : 1380, height: compact ? (book ? compactHeight : 580) : 900, ...readWindowBounds(userPreferences, workspace, kind, screen.getAllDisplays().map(display => display.workArea)), minWidth: compact ? 380 : kind === 'settings' ? 700 : 900, minHeight:480, alwaysOnTop:compact, skipTaskbar:compact, show:false, titleBarStyle:'hiddenInset', trafficLightPosition:{x:14,y:12}, backgroundColor: book ? '#c99d6b' : '#f3f7fd', webPreferences:{ preload:path.join(here,'preload.cjs'), sandbox:true, contextIsolation:true, nodeIntegration:false, spellcheck:true, backgroundThrottling:kind !== 'main' } });
  win.kind = kind; windows.add(win);
  rememberWindowBounds(win, userPreferences, workspace, kind);
  win.webContents.setWindowOpenHandler(({url}) => { if (trustedSender(url, origin)) openWindow(new URL(url).pathname + new URL(url).search); else if (allowedExternal(url)) void shell.openExternal(url); return {action:'deny'}; });
  win.webContents.on('will-navigate', (event,url) => { if (!trustedSender(url,origin)) { event.preventDefault(); if (allowedExternal(url)) void shell.openExternal(url); } });
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => windows.delete(win));
  win.on('close', (event) => { if (kind === 'main' && !quitting && process.platform === 'darwin') { event.preventDefault(); win.hide(); } });
  void win.loadURL(origin + route);
}
async function chooseWorkspace() {
  const selected = selectedWorkspaceArgument(process.argv.slice(1)); if (selected) return selected;
  if (process.env.THE_WAY_HERE_VAULT) return path.resolve(process.env.THE_WAY_HERE_VAULT);
  if (!app.isPackaged) return path.resolve(studio,'..');
  return prepareWorkspace({userData:app.getPath('userData'), resources:path.join(process.resourcesPath,'workspace-template')});
}
async function startRuntime() {
  const entry = app.isPackaged ? path.join(process.resourcesPath,'server/dist/desktop.js') : path.join(studio,'apps/server/dist/desktop.js');
    worker = utilityProcess.fork(entry,[],{ env:{...process.env, ...bundledNodeEnvironment({packaged:app.isPackaged,resources:process.resourcesPath}), TWH_DESKTOP_SECURE_SETTINGS:'1', TWH_APP_VERSION:app.getVersion(),
      ...(app.isPackaged ? {TWH_BUNDLED_ENGINE:path.join(process.resourcesPath,'workspace-template/knowledge-engine'), TWH_BUNDLED_PYTHON:path.join(process.resourcesPath,'python/bin/python3'), TWH_KNOWLEDGE_RUNNER:path.join(process.resourcesPath,'native/run-knowledge-tool.py'), TWH_OPERATOR:distribution.operator || '', TWH_PRIVACY_URL:distribution.privacyUrl || '', TWH_SUPPORT_URL:distribution.supportUrl || ''} : {}),
      TWH_APP_CACHE_ROOT:path.join(app.getPath('userData'), 'cache'), THE_WAY_HERE_VAULT:workspace, PATH:[...(app.isPackaged ? [path.join(process.resourcesPath,'python/bin')] : []), path.join(app.getPath('home'),'.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', process.env.PATH || '/usr/bin:/bin'].join(path.delimiter), THE_WAY_HERE_DEV:''}, stdio:'pipe', serviceName:'The Way Here knowledge runtime' });
  attachSecretService(worker, safeStorage);
  worker.stderr?.on('data', (data) => process.stderr.write(data));
  runtimeClient = new DesktopRuntime(worker);
  await runtimeClient.ready;
  const started = worker;
  worker.once('exit', () => { if (!quitting && worker === started) dialog.showErrorBox('本机运行时已停止','请退出并重新打开应用。已保存的生活记录仍在知识空间中。'); });
  return runtimeClient;
}

// 外观是应用级偏好，不分工作区。程序坞图标和关于面板跟它走：手记外观用那本笔记本的图标。
// 页面自己一启动就按同一个偏好选外壳；这里只管页面画出来之前就看得见的那几样。
function appearanceOf() { return userPreferences.get(workspace, 'desktop.appearance') === 'book' ? 'book' : 'default'; }
function showAppearanceIcon(appearance) {
  const file = `app-icon${appearance === 'book' ? '-book' : ''}.png`;
  const iconPath = app.isPackaged ? path.join(process.resourcesPath,'native',file) : path.join(studio,'apps/desktop/dist',file);
  const image = nativeImage.createFromPath(iconPath);
  // 图标文件不在（开发包没生成过）就保持现在的图标，不要把程序坞清空。
  if (image.isEmpty()) return;
  app.dock?.setIcon(image);
  app.setAboutPanelOptions({ applicationName: 'The Way Here', iconPath });
}
// 外观换了：程序坞图标和关于面板跟着换；英文在两种外观下是两份表，菜单和托盘的措辞要重建才换过来。
function followAppearance() {
  const next = appearanceOf();
  showAppearanceIcon(next);
  if (next === getAppearance()) return;
  setAppearance(next);
  installMenu();
}

function registerIPC() {
  ipcMain.on('desktop:preference', (event, operation, key, value, source) => {
    try {
      if (!trustedSender(event.senderFrame?.url, origin)) throw new Error('不受信任的页面');
      if (!['get', 'set'].includes(operation)) throw new Error('Invalid preference operation');
      event.returnValue = { value: operation === 'get' ? userPreferences.get(workspace, key) : userPreferences.set(workspace, key, value, source) };
      if (operation === 'set') {
        for (const win of windows) if (!win.isDestroyed()) win.webContents.send('desktop:preference-changed', key);
        if (key === 'desktop.appearance') followAppearance();
      }
    } catch (error) { event.returnValue = { error: error.message }; }
  });
  function handle(name, fn, withSender = false) { ipcMain.handle(name, (event,...args) => { if (!trustedSender(event.senderFrame?.url,origin)) throw new Error(t('不受信任的页面')); return withSender ? fn(event.sender, ...args) : fn(...args); }); }
  handle('desktop:update-state', () => updates.state);
  handle('desktop:update-check', () => updates.check());
  handle('desktop:update-download', () => updates.download());
  handle('desktop:update-install', () => updates.installWhenReady());
  handle('desktop:update-prepared', (sender, token, ready) => { if (typeof token !== 'string' || !updateReadiness.reply(sender.id, token, ready)) sender.send('desktop:update-resume'); }, true);
  handle('desktop:set-locale', (next) => {
    const chosen = next === 'en' ? 'en' : 'zh';
    setLocale(chosen);
    persistLocale(path.join(app.getPath('userData'), 'locale.json'), chosen);
    installMenu();
  });
  handle('desktop:window', (route,kind) => { if (!['reader','focus','settings','capture',undefined].includes(kind)) throw new Error(t('无效的窗口类型')); openWindow(route,kind); });
  handle('desktop:privacy', async () => { openWindow('/privacy', 'reader'); });
  handle('desktop:photos-status', sender => photosFor(sender).status(), true);
  handle('desktop:photos-filters', sender => photosFor(sender).filters(), true);
  handle('desktop:photos-authorize', sender => photosFor(sender).authorize(), true);
  handle('desktop:photos-search', (sender, input) => photosFor(sender).search(input), true);
  handle('desktop:photos-image', (sender, input) => photosFor(sender).image(input), true);
  handle('desktop:photos-cancel', sender => photosFor(sender).cancelSearch(), true);
  handle('desktop:photos-retain', (sender, input) => photosFor(sender).retain(input), true);
  handle('desktop:photos-export', (sender, input) => photosFor(sender).export(input), true);
  handle('desktop:photos-close', sender => { photoLibraries.get(sender)?.close(); photoLibraries.delete(sender); }, true);
  handle('desktop:photos-settings', () => shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Photos'));
  handle('desktop:folder-permission', async () => {
    const result = await dialog.showMessageBox({ type: 'warning', title: t('需要文件夹权限'), message: t('无法读写文件，请在系统设置中允许 The Way Here 访问该文件夹，然后重试。'), buttons: [t('打开系统设置'), t('取消')], cancelId: 1 });
    if (result.response === 0) await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders');
  });
  handle('desktop:choose-source-directory', async () => {
    const result = await dialog.showOpenDialog({ title: t('打开文件夹'), properties: ['openDirectory'] });
    if (result.canceled) return null;
    const selected = result.filePaths[0];
    const consent = await dialog.showMessageBox({ type: 'question', title: t('允许 AI 修改文件夹'), message: t('允许 AI 修改此文件夹及子文件夹中的内容？'), detail: selected, buttons: [t('允许并打开'), t('取消')], defaultId: 0, cancelId: 1 });
    if (consent.response !== 0) return null;
    try { await access(selected, constants.R_OK | constants.W_OK); }
    catch {
      await dialog.showMessageBox({ type: 'warning', title: t('需要文件夹权限'), message: t('无法读写此文件夹，请允许 The Way Here 访问后重新选择。'), detail: selected, buttons: [t('打开系统设置'), t('取消')], cancelId: 1 }).then(async result => { if (result.response === 0) await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders'); });
      return null;
    }
    return selected;
  });
  handle('desktop:reveal', async () => { const error = await shell.openPath(workspace); if (error) throw new Error(error); });
  handle('desktop:reveal-path', async (targetPath) => {
    if (!isRevealAllowed(targetPath, workspace, app.getPath('userData'))) throw new Error(t('无法在 Finder 中显示该目录'));
    const error = await shell.openPath(targetPath);
    if (error) throw new Error(error);
  });
  /** Move the open library's content into a folder that already exists, then restart into it. */
  async function moveContentTo(destination, note = '') {
    const planResponse = await runtimeClient.request(new Request(origin + `/api/storage/migration-plan?destination=${encodeURIComponent(destination)}`));
    const plan = await planResponse.json();
    if (!planResponse.ok) throw new Error(plan.error || t('无法生成迁移计划'));
    if (!plan.entries?.length) throw new Error(t('没有需要移动的知识库内容'));
    const summary = plan.entries.map(entry => `${entry.name} · ${entry.fileCount} 项`).join('\n');
    const proceed = await dialog.showMessageBox({ type: 'question', message: t('确认移动内容'), detail: t('目标位置：${destination}\n\n将移动：\n${summary}\n\n保持不动：其他知识库、演示知识库、对话历史、任务快照、录音缓存与 AI 配置。', { destination, summary }) + '\n\n' + t('迁移期间请保持电脑联网与供电，不要关闭应用。'), buttons: [t('开始迁移'), t('取消')], cancelId: 1 });
    if (proceed.response !== 0) return false;
    const migrateResponse = await runtimeClient.request(new Request(origin + '/api/storage/migrate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ destination, confirmed: true }) }));
    const result = await migrateResponse.json();
    if (!migrateResponse.ok) throw new Error(result.error || t('迁移未完成，原目录保持不变'));
    // 这句话指着界面上的两个按钮，两种外观叫法不一样。
    await dialog.showMessageBox({ type: 'info', message: t('迁移完成'), detail: (appearanceOf() === 'book'
      ? t('内容已复制到 ${destination}，应用将重启以启用新位置。原目录保留为恢复副本。在另一台 Mac 上新建笔记本时选择“打开已有笔记本”，再选同一个文件夹，即可一起维护它。', { destination })
      : t('内容已复制到 ${destination}，应用将重启以启用新位置。原目录保留为恢复副本。在另一台 Mac 上新建知识库时选择“打开已有知识库”，再选同一个文件夹，即可一起维护它。', { destination })) + (note ? '\n\n' + t(note) : '') });
    await saveWorkspace(app.getPath('userData'), workspace);
    app.relaunch({ args: process.argv.slice(1) }); app.quit(); return true;
  }
  handle('desktop:storage-move', async () => {
    const confirmation = await dialog.showMessageBox({ type: 'question', message: t('移动知识库内容位置'), detail: t('把当前知识库的原始文件、生成的 Wiki、梦境档案复制到你选择的新位置，并让这台 Mac 改用新位置。对话历史、任务快照、录音缓存与 AI 配置保留在本机。原目录将保留为恢复副本，确认无误后可自行清理。') + `\n\n${t('若选择 iCloud Drive 中的文件夹，内容会同步到你的 iCloud 账户。')}`, buttons: [t('选择位置'), t('取消')], cancelId: 1 });
    if (confirmation.response !== 0) return false;
    if (!await safeToInstallUpdate()) throw new Error(t('请先保存内容并完成正在进行的任务。'));
    try {
      const selection = await dialog.showOpenDialog({ title: t('选择新的内容存储位置'), message: t('选择一个空的或专用文件夹，例如 iCloud Drive 中的 The Way Here。'), properties: ['openDirectory', 'createDirectory'], defaultPath: process.platform === 'darwin' ? path.join(app.getPath('home'), 'Library', 'Mobile Documents', 'com~apple~CloudDocs') : undefined });
      if (selection.canceled) return false;
      return await moveContentTo(selection.filePaths[0]);
    } finally { updateReadiness.resume(windows); }
  });
  // The iPhone app reads one iCloud container only. Name that destination instead of leaving
  // the person to tell it apart from identically named folders elsewhere in iCloud Drive.
  const iphoneSharedDocuments = () => path.join(app.getPath('home'), 'Library', 'Mobile Documents', 'iCloud~com~thewayhere~shared', 'Documents');
  handle('desktop:storage-move-iphone', async () => {
    if (process.platform !== 'darwin') throw new Error(t('只有在 macOS 上才能与 iPhone 共享知识库。'));
    const destination = path.join(iphoneSharedDocuments(), 'The Way Here');
    const confirmation = await dialog.showMessageBox({ type: 'question', message: t('移到 iPhone 共享位置'), detail: t('把当前知识库的内容移到 iCloud 云盘中 The Way Here 的共享文件夹，iPhone 上的 The Way Here 就能记录和阅读同一份知识库。这台 Mac 改用新位置；原目录保留为恢复副本，确认无误后可自行清理。') + '\n\n' + t('移动后 iCloud 还要花几分钟把内容同步到 iPhone，文件多时更久；传完之前 iPhone 上看不到。') + `\n\n${t('目标位置：${destination}', { destination })}`, buttons: [t('继续'), t('取消')], cancelId: 1 });
    if (confirmation.response !== 0) return false;
    if (!await safeToInstallUpdate()) throw new Error(t('请先保存内容并完成正在进行的任务。'));
    try {
      // The migration needs the folder to exist. One made here and not moved into is taken away again.
      const existed = await access(destination).then(() => true, () => false);
      if (!existed) await mkdir(destination, { recursive: true });
      let moved = false;
      try { moved = await moveContentTo(destination, 'iPhone 要等 iCloud 同步完才能看到，通常几分钟。进度显示在“偏好设置 → 存储 → iPhone”。'); return moved; }
      finally { if (!moved && !existed) await rmdir(destination).catch(() => undefined); }
    } finally { updateReadiness.resume(windows); }
  });
  // iCloud uploads what was moved at its own pace. The storage page shows how far along that is,
  // so "the iPhone cannot see it yet" reads as waiting rather than as a failure.
  handle('desktop:icloud-sync-status', async (input) => {
    if (process.platform !== 'darwin') return { available: false };
    const binary = app.isPackaged ? path.join(process.resourcesPath, 'native/icloud-sync-status') : path.join(studio, 'apps/desktop/dist/icloud-sync-status');
    try { return { available: true, ...await icloudSyncStatus(binary, iphoneSharedDocuments(), input?.directory) }; }
    // The module checks the path itself; the page cannot point this at any other folder.
    catch (error) { if (error instanceof NotInSharedLocationError) throw new Error(t('这个知识库不在 iPhone 共享位置里。')); throw error; }
  });
  /** Null means the person cancelled the confirmation. */
  async function openContentFrom(destination) {
    const planResponse = await runtimeClient.request(new Request(origin + `/api/storage/open-plan?destination=${encodeURIComponent(destination)}`));
    const plan = await planResponse.json();
    if (!planResponse.ok) throw new Error(plan.error || t('无法读取这个文件夹'));
    const summary = plan.knowledgeBases.map(entry => entry.action === 'already-open' ? `${entry.name}（${t('已在这台 Mac 上打开')}）` : entry.name).join('\n');
    const proceed = await dialog.showMessageBox({ type: 'question', message: t('打开这个知识库'), detail: t('位置：${destination}\n\n将打开：\n${summary}\n\n对话历史、任务记录和偏好设置在每台 Mac 上各自独立，不随文件夹移动。', { destination, summary }), buttons: [t('打开'), t('取消')], defaultId: 0, cancelId: 1 });
    if (proceed.response !== 0) return null;
    const response = await runtimeClient.request(new Request(origin + '/api/vault/open', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ destination, confirmed: true }) }));
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || t('知识库未能打开'));
    return result;
  }
  // Open a folder another Mac put a library into. The main process owns the picker and
  // the confirmation; the page only learns the outcome.
  handle('desktop:storage-open', async () => {
    if (!await safeToInstallUpdate()) throw new Error(t('请先保存内容并完成正在进行的任务。'));
    try {
      const selection = await dialog.showOpenDialog({ title: t('打开已有知识库'), message: t('选择另一台 Mac 放入知识库的文件夹，例如 iCloud Drive 里的那一个。'), properties: ['openDirectory'], defaultPath: process.platform === 'darwin' ? path.join(app.getPath('home'), 'Library', 'Mobile Documents', 'com~apple~CloudDocs') : undefined });
      if (selection.canceled) return null;
      return await openContentFrom(selection.filePaths[0]);
    } finally { updateReadiness.resume(windows); }
  });
  // A library the iPhone left in the shared location needs no picker. The page names a folder
  // directly inside that location and nothing else.
  handle('desktop:storage-open-shared', async (input) => {
    if (process.platform !== 'darwin') throw new Error(t('只有在 macOS 上才能与 iPhone 共享知识库。'));
    const destination = sharedLocationDestination(input?.destination, iphoneSharedDocuments());
    if (!destination) throw new Error(t('这个知识库不在 iPhone 共享位置里。'));
    if (!await safeToInstallUpdate()) throw new Error(t('请先保存内容并完成正在进行的任务。'));
    try { return await openContentFrom(destination); } finally { updateReadiness.resume(windows); }
  });
  handle('desktop:speech-start', async (sender) => {
    if (speech || speechStarting) throw new Error('已有一段录音正在进行');
    speechStarting = true;
    try {
    if (process.platform !== 'darwin' || !await systemPreferences.askForMediaAccess('microphone')) throw new Error('请在系统设置中允许麦克风访问');
    const binary = app.isPackaged ? path.join(process.resourcesPath,'native/speech-capture') : path.join(studio,'apps/desktop/dist/speech-capture');
    await access(binary);
    let ready;
    const started = new Promise(resolve => { ready = resolve; });
    const current = speechSession(binary, event => {
      if (event.event === 'ready') ready();
      else if (event.event === 'recording') {
        speechRecordings.set(sender, event.recordingPath);
        if (!sender.isDestroyed()) sender.send('desktop:speech-backup');
      } else if (!sender.isDestroyed()) {
        if (event.event === 'processing') sender.send('desktop:speech-ended');
        else if (event.event === 'progress') sender.send('desktop:speech-progress', event.percent);
        else if (event.event === 'level') sender.send('desktop:speech-level', event.level);
        else if (event.event === 'transcript') sender.send('desktop:speech-transcript', event.text);
        else if (event.event === 'warning') sender.send('desktop:speech-warning', event.message);
      }
    }, path.join(app.getPath('userData'), 'cache', 'speech-recordings'));
    current.owner = sender;
    speech = current;
    current.result.finally(() => { if (!sender.isDestroyed()) sender.send('desktop:speech-ended'); }).catch(() => {});
    try { await Promise.race([started, current.result.then(() => { throw new Error('录音已结束，请重试。'); })]); }
    catch (error) { if (speech === current) speech = undefined; current.cancel(); throw error; }
    } finally { speechStarting = false; }
  }, true);
  handle('desktop:speech-reveal', async sender => { const recording = speechRecordings.get(sender); if (recording) { await access(recording); shell.showItemInFolder(recording); } }, true);
  handle('desktop:speech-pause', async (sender, paused) => { if (!speech || speech.owner !== sender || typeof paused !== 'boolean') throw new Error('没有当前窗口的录音'); await speech.pause(paused); }, true);
  handle('desktop:speech-stop', async (discard = false) => {
    if (!speech) return '';
    const current = speech;
    const recording = speechRecordings.get(current.owner);
    current.stop(discard === true);
    try {
      const text = await current.result;
      // Archive the original audio and transcript into the knowledge base after a kept capture.
      if (discard !== true && recording && runtimeClient && !runtimeClient.closed) {
        try {
          await runtimeClient.request(new Request(origin + '/api/capture/archive-recording', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ recordingPath: recording, transcript: text }) }));
        } catch (archiveError) { process.stderr.write(`recording archive skipped: ${archiveError?.message || archiveError}\n`); }
      }
      return text;
    } finally { speech = undefined; }
  });
  handle('desktop:badge', (count) => { if (!Number.isInteger(count) || count < 0 || count > 9999) throw new Error('无效的数量'); app.dock?.setBadge(count ? String(count) : ''); });
  handle('desktop:notify', (payload) => {
    if (!payload || typeof payload.title !== 'string' || typeof payload.body !== 'string') throw new Error('无效的通知');
    const route = localRoute(payload.route);
    // The native process is authoritative: all renderer windows share this foreground gate.
    if (BrowserWindow.getFocusedWindow()) return;
    if (Notification.isSupported()) { const notification = new Notification({title:payload.title.slice(0,100),body:payload.body.slice(0,300)}); notification.on('click', () => openWindow(route)); notification.show(); }
  });
}
async function openExistingWorkspace() {
  const selection = await dialog.showOpenDialog({title:t('打开已有知识空间'), message:t('选择之前使用的知识空间文件夹。日记与笔记请使用“打开文件夹”。'), properties:['openDirectory']});
  if (selection.canceled) return;
  const root = selection.filePaths[0];
  try { await access(path.join(root,'the-way-here.config.yaml')); }
  catch { dialog.showErrorBox(t('这不是已有的知识空间'), t('请选之前由 The Way Here 创建的知识空间。普通文档文件夹可以在应用的“资料”中连接。')); return; }
  const target = await realpath(root); await saveWorkspace(app.getPath('userData'), target);
  app.relaunch({args:workspaceRelaunchArguments(process.argv.slice(1),target)}); app.quit();
}
function installMenu() {
  const action = (label,accelerator,value) => ({label:t(label),accelerator,click:() => command(value)});
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {label:'The Way Here',submenu:[{role:'about'},...(app.isPackaged ? [{label:t('\u68c0\u67e5\u66f4\u65b0...'),click:() => void showUpdateCheck().catch(() => {})}] : []),action('偏好设置…','CmdOrCtrl+,','settings'),{label:t('隐私与数据使用'),click:() => openWindow('/privacy','reader')},{type:'separator'},{role:'services'},{type:'separator'},{role:'hide'},{role:'hideOthers'},{role:'unhide'},{type:'separator'},{role:'quit'}]},
    {label:t('文件'),submenu:[{label:t('打开已有知识空间…'),click:() => void openExistingWorkspace()},{label:t('打开已有知识库文件夹…'),click:() => command('open-knowledge-base')}, {type:'separator'},action('随手记','CmdOrCtrl+N','capture'),action('导入生活记录…','CmdOrCtrl+O','import'),action('在独立窗口打开','CmdOrCtrl+Return','detach'),action('深入聊聊','CmdOrCtrl+Shift+F','focus'),{type:'separator'},{role:'close'}]},
    {label:t('编辑'),submenu:[{role:'undo'},{role:'redo'},{type:'separator'},{role:'cut'},{role:'copy'},{role:'paste'},{role:'selectAll'}, {type:'separator'}, {role:'startSpeaking'},{role:'stopSpeaking'}]},
    {label:t('显示'),submenu:[action('搜索与命令','CmdOrCtrl+K','search'),action('AI 协作面板','CmdOrCtrl+Alt+I','inspector'),action('返回','CmdOrCtrl+[','back'),action('前进','CmdOrCtrl+]','forward'),{type:'separator'},{role:'resetZoom'},{role:'zoomIn'},{role:'zoomOut'},{role:'togglefullscreen'},...(!app.isPackaged ? [{role:'toggleDevTools'}] : [])]},
    {label:t('知识库'),submenu:Array.from({length:9},(_,i) => ({label:t('打开知识库 ${n}', { n: i + 1 }),accelerator:`CmdOrCtrl+${i+1}`,click:() => command(`knowledge-base:${i+1}`)}))},
    {label:t('窗口'),submenu:[{role:'minimize'},{role:'zoom'},{role:'front'}, {label:t('主窗口'),click:showMain}]},
  ]));
  if (!tray) {
    const trayPath = app.isPackaged ? path.join(process.resourcesPath,'native/trayTemplate.png') : path.join(studio,'apps/desktop/dist/trayTemplate.png');
    const image = nativeImage.createFromPath(trayPath);
    image.setTemplateImage(true);
    tray = new Tray(image);
    tray.setToolTip('The Way Here');
  }
  tray.setContextMenu(Menu.buildFromTemplate([{label:t('随手记'),click:() => openWindow('/capture','capture')},{label:t('打开 The Way Here'),click:showMain},{type:'separator'},{role:'quit'}]));
}
app.whenReady().then(async () => {
  setLocale(readPersistedLocale(path.join(app.getPath('userData'), 'locale.json')));
  if (app.isPackaged) {
    try { distribution = JSON.parse(await readFile(path.join(process.resourcesPath,'release-metadata.json'),'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  userPreferences = new UserPreferences(app.getPath('userData'));
  workspace = await chooseWorkspace(); if (!workspace) return app.quit();
  workspace = await realpath(workspace);
  // 选好工作区才知道外观；之后的对话框、菜单和托盘都按它取英文。
  setAppearance(appearanceOf());
  runtimeClient = await startRuntime();
  origin = `https://workspace-${createHash('sha256').update(workspace).digest('hex').slice(0,20)}.localhost`;
  session.defaultSession.protocol.handle('https', async (request) => {
    if (!trustedSender(request.url,origin)) return net.fetch(request,{bypassCustomProtocolHandlers:true});
    const url = new URL(request.url);
    if (url.pathname === '/api/events') return request.method === 'GET' ? runtimeClient.events(request.signal) : new Response(null,{status:405});
    if (url.pathname.startsWith('/api/')) return runtimeClient.request(request);
    const webRoot = app.isPackaged ? path.join(process.resourcesPath,'web') : path.join(studio,'apps/web/dist');
    return assetResponse(request, webRoot, url => net.fetch(url));
  });
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => callback(trustedSender(contents?.getURL(),origin) && permission === 'media'));
  session.defaultSession.setPermissionCheckHandler((contents, permission) => trustedSender(contents?.getURL(),origin) && permission === 'media');
  showAppearanceIcon(appearanceOf());
  const installer = createMacInstaller({ onError:() => updates?.installationFailed() });
  updates = new UpdateChecker({ version:app.getVersion(), arch:process.arch, systemVersion:process.getSystemVersion(), enabled:app.isPackaged, installer, canInstall:safeToInstallUpdate, fetch:(url, options) => net.fetch(url, { ...options, bypassCustomProtocolHandlers:true }), onChange:state => {
    if (state.status === 'install-error') { quitting = false; updateReadiness.resume(windows); }
    if (state.status === 'installing') quitting = true;
    for (const win of windows) if (!win.isDestroyed()) win.webContents.send('desktop:update-state', state);
  } });
  updateTimer = setTimeout(checkUpdatesAutomatically, 10_000); updateTimer.unref();
  updateInterval = setInterval(checkUpdatesAutomatically, 60_000); updateInterval.unref();
  installInterval = setInterval(() => { if (updates.state.status === 'ready') void updates.installWhenReady(); }, 2000); installInterval.unref();
  registerIPC(); installMenu(); openWindow('/','main');
}).catch(async (error) => { console.error('Desktop startup failed:',error); if (!app.commandLine.hasSwitch('diagnostics')) { const settingsFailure = error.message?.startsWith('AI 设置暂时无法读取'); const result = await dialog.showMessageBox({type:'error',message:t(settingsFailure ? 'AI 设置暂时无法读取' : '暂时无法打开知识空间'),detail:t(error.message),buttons:settingsFailure ? [t('退出')] : [t('退出'),t('打开已有知识空间…')],defaultId:0,cancelId:0}); if (!settingsFailure && result.response === 1) await openExistingWorkspace(); } app.quit(); });
app.on('activate',showMain);
app.on('before-quit', () => { quitting = true; clearTimeout(updateTimer); clearInterval(updateInterval); clearInterval(installInterval); updateReadiness.dispose(); updates?.dispose(); speech?.cancel(); for (const library of photoLibraries.values()) library.close(); photoLibraries.clear(); worker?.kill(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

app.whenReady().then(() => { globalShortcut.register('CommandOrControl+Shift+N', () => { if (origin) openWindow('/capture', 'capture'); }); });
app.on('will-quit', () => globalShortcut.unregisterAll());
