import { readFile, mkdir, cp, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { downloadVerifiedRelease, verifyPublicRangeProbe } from './download-verified-release.mjs';
import { siteUpdateManifest } from './prepare-update-feed.mjs';
import { SITE_URL } from './site-address.mjs';
import { isReleaseAssetURL, SITE_MANIFEST_BASE } from '../apps/desktop/src/updates.mjs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const studio = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const destination = path.join(studio, '.runtime/direct-site/dist');
const urlValue = process.env.TWH_DOWNLOAD_URL;
const escape = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
let releaseNotes = '';
let slot = '<p class="pending" role="status">Mac 版正在准备，暂未开放下载</p><p id="details">正式安装包就绪后，这里会提供下载入口。</p>';
// 客户端更新清单与原生清单：发布时才生成，预览不带。
let feedFile, manifestFile, manifestUrl, manifest;
if (urlValue) {
  const url = new URL(urlValue);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('下载地址必须为不含凭据的公开 HTTPS 地址');
  const release = JSON.parse(await readFile(path.join(studio, '.runtime/direct/release.json'), 'utf8'));
  if (release.ready !== true || release.startupVerified !== true || !['arm64','x64'].includes(release.arch) || !/^[a-f0-9]{64}$/.test(release.sha256)) throw new Error('正式发布记录或安装启动验证未通过，拒绝启用下载按钮');
  if (path.basename(release.filename) !== release.filename || !release.filename.endsWith('.dmg')) throw new Error('安装包文件名无效');
  const artifact = path.join(studio, '.runtime/direct', release.filename);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(artifact)) hash.update(chunk);
  if (hash.digest('hex') !== release.sha256) throw new Error('安装包已改变，请重新完成签名、公证流程');
  for (const [command, args] of [
    ['xcrun', ['stapler','validate',artifact]],
    ['/usr/sbin/spctl', ['--assess','--type','open','--context','context:primary-signature',artifact]],
  ]) {
    const result = spawnSync(command,args,{stdio:'inherit'});
    if (result.status !== 0) throw new Error('安装包安全验证失败');
  }
  // Verify the exact hosted bytes, rather than enabling a button to an old build.
  // When the release host (GitHub Releases API) has already certified the full-file SHA-256
  // of the public asset, an anonymous head+tail Range probe confirms public reachability and
  // exact byte delivery without re-downloading hundreds of megabytes over throttled links.
  const hostedAssetUrl = process.env.TWH_HOSTED_ASSET_URL;
  const hostedAssetDigest = process.env.TWH_HOSTED_ASSET_DIGEST;
  if (hostedAssetUrl && process.env.TWH_VERIFY_FULL_DOWNLOAD !== '1') {
    const assetUrl = new URL(hostedAssetUrl);
    if (assetUrl.protocol !== 'https:' || assetUrl.hostname !== 'api.github.com' || assetUrl.username || assetUrl.password) {
      throw new Error('托管资产校验地址必须是无凭据的 GitHub API HTTPS 地址');
    }
    if (hostedAssetDigest !== `sha256:${release.sha256}`) {
      throw new Error('托管资产的 SHA-256 摘要与本地已公证安装包不一致');
    }
    await verifyPublicRangeProbe({ url: assetUrl.href, artifact, size: release.size, headers: { accept: 'application/octet-stream' } });
  } else {
    const downloaded = await downloadVerifiedRelease({ url:url.href, destination:path.join(studio, '.runtime/direct-site/downloads', release.filename), size:release.size, algorithm:'sha256', digest:release.sha256 });
    const installed = spawnSync(process.execPath, ['scripts/verify-installed-desktop.mjs', downloaded], { cwd:studio, stdio:'inherit' });
    if (installed.status !== 0) throw new Error('线上安装包实际安装或启动失败，拒绝启用下载按钮');
  }
  // 客户端从官网读原生更新清单，安装包经 GitHub API 的资产地址下载，不再经过 github.com。
  // 本地清单先与已验证的 ZIP 对上，再确认该地址匿名可达、返回的就是这份 ZIP 的首尾字节。
  const installerAssetUrl = process.env.TWH_HOSTED_INSTALLER_URL;
  if (!release.installer) throw new Error('缺少已验证的 ZIP，客户端将无法从官网更新');
  const zip = path.join(studio, '.runtime/direct', release.installer.filename);
  const zipHash = createHash('sha512');
  for await (const chunk of createReadStream(zip)) zipHash.update(chunk);
  if (zipHash.digest('base64') !== release.installer.sha512) throw new Error('ZIP 已改变，请重新完成验证流程');
  if (!isReleaseAssetURL(installerAssetUrl)) throw new Error('ZIP 的托管资产地址必须是无凭据的 GitHub API HTTPS 地址');
  await verifyPublicRangeProbe({ url:installerAssetUrl, artifact:zip, size:release.installer.size, headers:{ accept:'application/octet-stream' } });
  const native = YAML.parse(await readFile(path.join(studio, '.runtime/direct/latest-mac.yml'), 'utf8'));
  manifest = siteUpdateManifest(native, release, installerAssetUrl);
  // 生成的目录按 <站点根>/download/<文件> 发布到官网，客户端读取的清单地址去掉这段前缀就是这里的相对路径。
  const root = `${new URL(SITE_URL).pathname}/download/`, pathname = new URL(SITE_MANIFEST_BASE(release.version)).pathname;
  if (!pathname.startsWith(root)) throw new Error(`客户端读取更新清单的地址不在官网 ${root} 之下`);
  manifestFile = `${pathname.slice(root.length)}latest-mac.yml`;
  manifestUrl = `${pathname}latest-mac.yml`;
  feedFile = `${root}update.json`;
  // Publish notes from the same verified release; never retain a prior version's changelog.
  const feed = JSON.parse(await readFile(path.join(studio, '.runtime/direct/update.json'), 'utf8'));
  if (feed.version !== release.version || typeof feed.notes?.zh !== 'string') throw new Error('官网更新说明与安装包版本不一致');
  releaseNotes = `<h2>本次更新 · ${escape(release.version)}</h2>` + feed.notes.zh.split(/\n\s*\n/).map(paragraph => `<p>${escape(paragraph)}</p>`).join('');
  const chip = release.arch === 'arm64' ? 'Apple Silicon' : 'Intel';
  const system = /^\d+(?:\.\d+){0,2}$/.test(release.minimumSystemVersion || '') ? ` · macOS ${escape(release.minimumSystemVersion)} 或更新版本` : '';
  slot = `<a id="download" href="${escape(url.href)}">下载 Mac 版 · ${chip}</a><p id="details">版本 ${escape(release.version)}${system} · ${Math.ceil(release.size / 1000 / 1000)} MB</p>`;
}
await mkdir(destination,{recursive:true});
await cp(path.join(studio,'docs/direct-download/site'),destination,{recursive:true});
const source = await readFile(path.join(destination,'index.html'),'utf8');
await writeFile(path.join(destination,'index.html'),source.replace('<!-- RELEASE_SLOT -->',slot).replace('<!-- RELEASE_NOTES_SLOT -->',releaseNotes));
if (urlValue) {
  await mkdir(path.dirname(path.join(destination,manifestFile)),{recursive:true});
  await writeFile(path.join(destination,manifestFile),YAML.stringify(manifest));
  await cp(path.join(studio,'.runtime/direct/update.json'),path.join(destination,'update.json'));
}
console.log(`${urlValue ? '已验证线上文件并启用下载' : '已准备待发布预览，下载按钮尚未启用'}：${destination}${urlValue ? `，含客户端更新清单 ${feedFile} 与 ${manifestUrl}` : ''}`);
