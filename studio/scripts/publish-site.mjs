// Publish the official site for the finished release. The download page is rebuilt
// from the hosted installer, pushed to this repository's GitHub Pages branch, and
// every published file is then read back from the public address. No credentials in files.
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_BRANCH, SITE_REPOSITORY, SITE_URL } from './site-address.mjs';

const studio = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(studio, 'docs/direct-download/site');
const home = path.join(studio, 'docs/direct-download/home.html');
const generated = path.join(studio, '.runtime/direct-site/dist');
const release = JSON.parse(await readFile(path.join(studio, '.runtime/direct/release.json'), 'utf8'));
if (release.ready !== true || release.startupVerified !== true) throw new Error('先完成当前版本的构建、公证与安装启动验收');
const execute = (command, args, cwd = studio) => spawnSync(command, args, { cwd, encoding:'utf8', stdio:['ignore','pipe','pipe'] });
function run(command, args, cwd) {
  const result = execute(command, args, cwd);
  if (result.status !== 0) throw new Error(`${command} ${args[0]} 执行失败：${result.stderr || result.error || ''}`);
  return result.stdout;
}
// GitHub API reads double as existence probes; a failed call means "not there yet".
const probe = target => { const result = execute('gh', ['api', target]); return result.status === 0 ? JSON.parse(result.stdout) : null; };
const pause = () => new Promise(resolve => setTimeout(resolve, 10_000));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
async function listFiles(directory, prefix = '') {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes:true })) files.push(...(entry.isDirectory() ? await listFiles(path.join(directory, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`]));
  return files.sort();
}
// Rebuild from the hosted installer, so the button can only describe this release.
const installer = `https://github.com/${SITE_REPOSITORY}/releases/download/mac-v${release.version}/${release.filename}`;
await rm(generated, { recursive:true, force:true });
const prepared = spawnSync(process.execPath, ['scripts/prepare-direct-site.mjs'], { cwd:studio, stdio:'inherit', env:{ ...process.env, TWH_DOWNLOAD_URL:installer } });
if (prepared.status !== 0) throw new Error('官网页面未生成：线上安装包校验或安装启动验收失败');
const files = await listFiles(generated);
if (!files.length || files.join('\n') !== (await listFiles(source)).join('\n')) throw new Error('生成的页面与站点源码不一致，请重新生成');
const page = await readFile(path.join(generated, 'index.html'), 'utf8');
if (!page.includes(`版本 ${release.version}`) || !page.includes(`/mac-v${release.version}/`)) throw new Error('下载页不是当前版本，拒绝发布');
const remote = run('git', ['remote','get-url','origin']).trim();
if (!new RegExp(`^(?:git@github\\.com:|https://github\\.com/)${SITE_REPOSITORY}(?:\\.git)?$`).test(remote)) throw new Error(`origin 必须指向 ${SITE_REPOSITORY}：官网与安装包放在同一仓库`);
const work = await mkdtemp(path.join(os.tmpdir(), 'twh-site-'));
let commit;
try {
  run('git', ['init','--quiet','--initial-branch',SITE_BRANCH], work);
  // Continue the published history, so the push is always a fast-forward.
  if (probe(`repos/${SITE_REPOSITORY}/branches/${SITE_BRANCH}`)) {
    run('git', ['fetch','--quiet',remote,SITE_BRANCH], work);
    run('git', ['reset','--quiet','--soft','FETCH_HEAD'], work);
  }
  await cp(generated, path.join(work,'download'), { recursive:true });
  await cp(home, path.join(work,'index.html'));
  await writeFile(path.join(work,'.nojekyll'), '');
  run('git', ['add','--all','--force'], work);
  if (run('git', ['status','--porcelain'], work).trim()) run('git', ['commit','--quiet','--message',`官网同步 ${release.version}`], work);
  commit = run('git', ['rev-parse','HEAD'], work).trim();
  run('git', ['push','--quiet',remote,`HEAD:refs/heads/${SITE_BRANCH}`], work);
} finally { await rm(work, { recursive:true, force:true }); }
const settings = `repos/${SITE_REPOSITORY}/pages`;
if (!probe(settings)) run('gh', ['api','--method','POST',settings,'-f','build_type=legacy','-f',`source[branch]=${SITE_BRANCH}`,'-f','source[path]=/']);
const site = probe(settings);
const address = value => { const url = new URL(value); return url.host + url.pathname.replace(/\/$/, ''); };
if (!site || site.source?.branch !== SITE_BRANCH || address(site.html_url) !== address(SITE_URL)) throw new Error(`GitHub Pages 没有指向预期地址：${site?.html_url ?? '未启用'}`);
const deadline = Date.now() + 15 * 60_000;
for (;;) {
  const build = probe(`repos/${SITE_REPOSITORY}/pages/builds/latest`);
  if (build?.commit === commit && build.status === 'built') break;
  if (build?.commit === commit && build.status === 'errored') throw new Error(`GitHub Pages 构建失败：${build.error?.message ?? ''}`);
  if (Date.now() > deadline) throw new Error('等待 GitHub Pages 构建超时');
  await pause();
}
const published = [['', home], ...files.map(file => [file === 'index.html' ? 'download/' : `download/${file}`, path.join(generated, file)])];
const digests = new Map();
for (const [route, file] of published) digests.set(`${SITE_URL}/${route}`, sha256(await readFile(file)));
for (;;) {
  const stale = [];
  for (const [url, digest] of digests) {
    const response = await fetch(url, { headers:{ 'cache-control':'no-cache' } });
    if (!response.ok || sha256(Buffer.from(await response.arrayBuffer())) !== digest) stale.push(`${url} ${response.status}`);
  }
  if (!stale.length) break;
  if (Date.now() > deadline) throw new Error(`公开地址尚未返回本次发布的内容：${stale.join('，')}`);
  await pause();
}
await writeFile(path.join(studio, '.runtime/direct-site/publish.json'), JSON.stringify({ version:release.version, commit, publishedAt:new Date().toISOString(), urls:[...digests.keys()] }, null, 2));
console.log(`官网已发布并从公开地址核验：${SITE_URL}/download/`);
