// Publish only the exact signed/notarized bytes in release.json. No credentials in files.
import { readFile, writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import YAML from 'yaml';
import { compareVersions } from '../apps/desktop/src/updates.mjs';
import { writeUpdateFeed, readReleaseNotes } from './prepare-update-feed.mjs';
const studio = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(studio, '.runtime/direct');
const release = JSON.parse(await readFile(path.join(output, 'release.json'), 'utf8'));
const manifest = JSON.parse(await readFile(path.join(studio, 'apps/desktop/package.json'), 'utf8'));
if (!release.ready || !release.startupVerified || !release.autoUpdateVerified || !release.preferencesVerified || !release.installer || release.installer.filename !== `The-Way-Here-${release.version}-${release.arch}.zip` || release.version !== manifest.version || path.basename(release.filename) !== release.filename) throw new Error('Build, notarize and verify DMG/ZIP startup of the current version first');
const artifact = path.join(output, release.filename);
const hash = createHash('sha256'); for await (const chunk of createReadStream(artifact)) hash.update(chunk);
if (hash.digest('hex') !== release.sha256) throw new Error('Artifact changed after notarization');
const zip = path.join(output, release.installer.filename);
const zipHash = createHash('sha512'); for await (const chunk of createReadStream(zip)) zipHash.update(chunk);
if (zipHash.digest('base64') !== release.installer.sha512) throw new Error('ZIP changed after verification');
// Use absolute versioned URLs: publishing another release cannot redirect an
// in-progress download to a different ZIP.
const nativeFeed = path.join(output, 'latest-mac.yml');
await writeFile(nativeFeed, YAML.stringify({ version:release.version, files:[{url:`https://github.com/lihaozheCharlie/the-way-here/releases/download/mac-v${release.version}/${release.installer.filename}`,sha512:release.installer.sha512,size:release.installer.size}], path:release.installer.filename, sha512:release.installer.sha512, releaseDate:new Date().toISOString() }));
function run(command, args, capture = false) {
  const result = spawnSync(command, args, { cwd:studio, encoding:'utf8', stdio:capture ? 'pipe' : 'inherit', env:process.env });
  if (result.status !== 0) throw new Error(`${command} failed${capture ? ': ' + result.stderr : ''}`);
  return result.stdout;
}
run('xcrun', ['stapler','validate',artifact]);
run('/usr/sbin/spctl', ['--assess','--type','open','--context','context:primary-signature',artifact]);
const notes = await readReleaseNotes();
if (!notes.zh && !notes.en) throw new Error('Set TWH_RELEASE_NOTES_ZH or TWH_RELEASE_NOTES_EN to a release-notes file');
const feed = await writeUpdateFeed(release, path.join(output, 'update.json'), notes);
await writeFile(path.join(output, 'SHA256SUMS.txt'), `${release.sha256}  ${release.filename}\n`);
const notePath = path.join(output, 'release-notes.md');
await writeFile(notePath, [notes.zh, notes.en, `macOS ${release.minimumSystemVersion}+ · ${release.arch} · ${Math.ceil(release.size / 1_000_000)} MB`, `SHA-256: ${release.sha256}`].filter(Boolean).join('\n\n'));
async function sha256File(file) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest('hex');
}
const uploads = [
  { file: artifact, name: release.filename, size: release.size, sha256: release.sha256 },
  { file: zip, name: release.installer.filename, size: release.installer.size, sha256: await sha256File(zip) },
  { file: nativeFeed, name: 'latest-mac.yml', size: (await readFile(nativeFeed)).length, sha256: await sha256File(nativeFeed) },
  { file: path.join(output, 'SHA256SUMS.txt'), name: 'SHA256SUMS.txt', size: (await readFile(path.join(output, 'SHA256SUMS.txt'))).length, sha256: await sha256File(path.join(output, 'SHA256SUMS.txt')) },
  { file: path.join(output, 'update.json'), name: 'update.json', size: (await readFile(path.join(output, 'update.json'))).length, sha256: await sha256File(path.join(output, 'update.json')) },
];
const repo = 'lihaozheCharlie/the-way-here', tag = `mac-v${release.version}`;
const previous = JSON.parse(run('gh', ['release','view','--repo',repo,'--json','tagName'], true));
if (!/^mac-v/.test(previous.tagName) || compareVersions(release.version, previous.tagName.slice(5)) <= 0) throw new Error('The release version must be newer than the current public version');
const probe = spawnSync('gh', ['release','view',tag,'--repo',repo,'--json','isDraft,assets'], { cwd:studio, encoding:'utf8' });
let existingAssets = [];
if (probe.status === 0) {
  const existing = JSON.parse(probe.stdout);
  if (!existing.isDraft) throw new Error('This version is already public; increment the version before publishing');
  existingAssets = existing.assets || [];
} else {
  if (!/release not found|HTTP 404/.test(probe.stderr)) throw new Error('Cannot determine release state; check GitHub login/network');
  run('gh', ['release','create',tag,'--repo',repo,'--title',`The Way Here ${release.version}`,'--notes-file',notePath,'--draft']);
}
// Upload one asset at a time with retry and skip already-verified assets in the draft,
// so a mid-transfer hiccup never restarts a 500 MB multi-asset upload from zero.
for (const item of uploads) {
  const present = existingAssets.find(asset => asset.name === item.name);
  if (present?.size === item.size && present?.digest === `sha256:${item.sha256}`) {
    console.log(`Skipping already-verified draft asset: ${item.name}`);
    continue;
  }
  let ok = false;
  let lastError = '';
  for (let attempt = 1; attempt <= 3; attempt++) {
    console.log(`Uploading ${item.name} (attempt ${attempt}/3)...`);
    const started = Date.now();
    // Bounded so a collapsed route fails with a name instead of hanging the release for hours.
    const result = spawnSync('gh', ['release','upload',tag,item.file,'--clobber','--repo',repo], { cwd:studio, encoding:'utf8', stdio:'inherit', env:process.env, timeout:60 * 60_000 });
    if (result.status === 0) { ok = true; break; }
    lastError = result.error?.code === 'ETIMEDOUT' ? 'timed out after 60 min' : `exit ${result.status ?? result.signal}`;
    console.log(`  ${item.name}: ${lastError} after ${Math.round((Date.now() - started) / 1000)}s`);
  }
  if (!ok) throw new Error(`Failed to upload ${item.name} after 3 attempts (${lastError}); draft remains unpublished`);
}
const hosted = JSON.parse(run('gh', ['release','view',tag,'--repo',repo,'--json','assets,isDraft'], true));
if (!hosted.isDraft) throw new Error('Expected draft release before publication');
for (const item of uploads) {
  const remote = hosted.assets.find(asset => asset.name === item.name);
  if (remote?.size !== item.size || remote?.digest !== `sha256:${item.sha256}`) {
    throw new Error(`Uploaded artifact/feed verification failed for ${item.name}; draft remains unpublished`);
  }
}
run('gh', ['release','edit',tag,'--repo',repo,'--draft=false','--latest','--notes-file',notePath]);
console.log(`Published ${feed.version}. Installed clients read update.json from the official site, then from the fixed latest-release address.`);
