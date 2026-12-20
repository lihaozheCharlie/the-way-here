// Publish the official site for the finished release. The download page is rebuilt
// after verifying the public hosted installer via GitHub's API and Range probe,
// committed fast-forward to gh-pages via the GitHub Git Data API (no SSH/proxy needed),
// and every published file is read back from the public address. No credentials in files.
// The client update feed and native manifest ride along, so installed apps can update
// through the site and GitHub's API without going through github.com.
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_BRANCH, SITE_REPOSITORY, SITE_URL } from './site-address.mjs';
import { SITE_MANIFEST_BASE, UPDATE_FEED_URLS } from '../apps/desktop/src/updates.mjs';

const studio = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(studio, 'docs/direct-download/site');
const home = path.join(studio, 'docs/direct-download/home.html');
const generated = path.join(studio, '.runtime/direct-site/dist');
const release = JSON.parse(await readFile(path.join(studio, '.runtime/direct/release.json'), 'utf8'));
if (release.ready !== true || release.startupVerified !== true) throw new Error('先完成当前版本的构建、公证与安装启动验收');
const execute = (command, args, cwd = studio, input) => spawnSync(command, args, { cwd, encoding:'utf8', input, stdio:[input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
function run(command, args, cwd, input) {
  const result = execute(command, args, cwd, input);
  if (result.status !== 0) throw new Error(`${command} ${args[0]} 执行失败：${result.stderr || result.error || ''}`);
  return result.stdout;
}
function apiJson(method, endpoint, body) {
  const args = ['api', '--method', method, endpoint];
  const payload = body === undefined ? undefined : JSON.stringify(body);
  if (payload !== undefined) args.push('--input', '-');
  return JSON.parse(run('gh', args, studio, payload));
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
// Verify the public GitHub Release metadata via api.github.com before building the page.
const tag = `mac-v${release.version}`;
const installer = `https://github.com/${SITE_REPOSITORY}/releases/download/${tag}/${release.filename}`;
const hostedRelease = probe(`repos/${SITE_REPOSITORY}/releases/tags/${tag}`);
if (!hostedRelease || hostedRelease.draft !== false) throw new Error(`未找到已公开的发布 ${tag}，请先完成 desktop:publish`);
const hostedAsset = (hostedRelease.assets || []).find(asset => asset.name === release.filename && asset.browser_download_url === installer);
if (!hostedAsset || hostedAsset.size !== release.size || hostedAsset.digest !== `sha256:${release.sha256}`) {
  throw new Error(`公开资产 ${release.filename} 缺失或与已公证版本不一致，拒绝发布官网`);
}
// The site's manifest will point clients at the hosted ZIP's GitHub API address,
// so the hosted ZIP must be the verified one as well.
const zipDigest = createHash('sha256');
if (release.installer) for await (const chunk of createReadStream(path.join(studio, '.runtime/direct', release.installer.filename))) zipDigest.update(chunk);
const hostedZip = release.installer && (hostedRelease.assets || []).find(asset => asset.name === release.installer.filename);
if (!hostedZip || hostedZip.size !== release.installer.size || hostedZip.digest !== `sha256:${zipDigest.digest('hex')}`) {
  throw new Error(`公开资产 ${release.installer?.filename ?? 'ZIP'} 缺失或与已验证版本不一致，拒绝发布官网`);
}
if (UPDATE_FEED_URLS[0] !== `${SITE_URL}/download/update.json` || SITE_MANIFEST_BASE(release.version) !== `${SITE_URL}/download/update/mac-v${release.version}/`) {
  throw new Error('客户端读取更新清单的地址与官网发布地址不一致');
}
await rm(generated, { recursive:true, force:true });
const prepared = spawnSync(process.execPath, ['scripts/prepare-direct-site.mjs'], {
  cwd:studio,
  stdio:'inherit',
  env:{
    ...process.env,
    TWH_DOWNLOAD_URL:installer,
    TWH_HOSTED_ASSET_URL:hostedAsset.url,
    TWH_HOSTED_ASSET_DIGEST:hostedAsset.digest,
    TWH_HOSTED_INSTALLER_URL:hostedZip.url,
  },
});
if (prepared.status !== 0) throw new Error('官网页面未生成：线上安装包校验或安装启动验收失败');
const files = await listFiles(generated);
const expected = [...await listFiles(source), 'update.json', `update/mac-v${release.version}/latest-mac.yml`].sort();
if (!files.length || files.join('\n') !== expected.join('\n')) throw new Error('生成的页面与站点源码不一致，请重新生成');
const page = await readFile(path.join(generated, 'index.html'), 'utf8');
if (!page.includes(`版本 ${release.version}`) || !page.includes(`/mac-v${release.version}/`)) throw new Error('下载页不是当前版本，拒绝发布');
const remote = run('git', ['remote','get-url','origin']).trim();
if (!new RegExp(`^(?:git@github\\.com:|https://github\\.com/)${SITE_REPOSITORY}(?:\\.git)?$`).test(remote)) throw new Error(`origin 必须指向 ${SITE_REPOSITORY}：官网与安装包放在同一仓库`);

// Publish the small static tree fast-forward through the GitHub Git Data API,
// avoiding SSH ProxyCommand and throttled git-over-github.com pushes.
const siteEntries = [
  ['index.html', await readFile(home)],
  ['.nojekyll', Buffer.alloc(0)],
  ...(await Promise.all(files.map(async file => [`download/${file}`, await readFile(path.join(generated, file))]))),
];
const existingRef = probe(`repos/${SITE_REPOSITORY}/git/ref/heads/${SITE_BRANCH}`);
const parentSha = existingRef?.object?.sha;
const parentTreeSha = parentSha ? apiJson('GET', `repos/${SITE_REPOSITORY}/git/commits/${parentSha}`).tree.sha : undefined;
const tree = [];
for (const [entryPath, bytes] of siteEntries) {
  const blob = apiJson('POST', `repos/${SITE_REPOSITORY}/git/blobs`, { content: bytes.toString('base64'), encoding: 'base64' });
  tree.push({ path: entryPath, mode: '100644', type: 'blob', sha: blob.sha });
}
const createdTree = apiJson('POST', `repos/${SITE_REPOSITORY}/git/trees`, { tree });
let commit = parentSha;
if (!parentSha || createdTree.sha !== parentTreeSha) {
  const createdCommit = apiJson('POST', `repos/${SITE_REPOSITORY}/git/commits`, {
    message: `官网同步 ${release.version}`,
    tree: createdTree.sha,
    parents: parentSha ? [parentSha] : [],
  });
  commit = createdCommit.sha;
  if (parentSha) apiJson('PATCH', `repos/${SITE_REPOSITORY}/git/refs/heads/${SITE_BRANCH}`, { sha: commit, force: false });
  else apiJson('POST', `repos/${SITE_REPOSITORY}/git/refs`, { ref: `refs/heads/${SITE_BRANCH}`, sha: commit });
}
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
// GitHub Pages 可以把上一版 update.json 缓存到 10 分钟，并且不认 no-cache 请求头；
// 等它过期只占更新清单自己的时限，不挤占页面核验。
const feeds = new Set([UPDATE_FEED_URLS[0], `${SITE_MANIFEST_BASE(release.version)}latest-mac.yml`]);
const feedDeadline = Date.now() + 12 * 60_000;
for (;;) {
  const stale = [];
  let blocking = 0;
  for (const [url, digest] of digests) {
    const response = await fetch(url, { headers:{ 'cache-control':'no-cache' } });
    if (!response.ok || sha256(Buffer.from(await response.arrayBuffer())) !== digest) {
      stale.push(`${url} ${response.status}`);
      if (!feeds.has(url)) blocking++;
    }
  }
  if (!stale.length) break;
  if (Date.now() > (blocking ? deadline : feedDeadline)) throw new Error(`公开地址尚未返回本次发布的内容：${stale.join('，')}`);
  await pause();
}
await writeFile(path.join(studio, '.runtime/direct-site/publish.json'), JSON.stringify({ version:release.version, commit, publishedAt:new Date().toISOString(), urls:[...digests.keys()] }, null, 2));
console.log(`官网已发布并从公开地址核验（含客户端更新清单）：${SITE_URL}/download/`);
