import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile, lstat, rm, rename, copyFile, chmod } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const NODE_RUNTIME = Object.freeze(JSON.parse(await readFile(new URL('./node-runtime-manifest.json', import.meta.url), 'utf8')));
const DEFAULT_NODE_MIRRORS = Object.freeze([
  'https://mirrors.tuna.tsinghua.edu.cn/nodejs-release/',
  'https://npmmirror.com/mirrors/node/',
]);
const insist = (condition, message) => { if (!condition) throw new Error(message); };
const digest = data => createHash('sha256').update(data).digest('hex');
function normalizeMirrorBase(value) {
  const url = new URL(value.trim());
  insist(url.protocol === 'https:' && !url.username && !url.password, `Node mirror must be a public HTTPS URL: ${value}`);
  return url.href.endsWith('/') ? url.href : `${url.href}/`;
}
export function nodeDownloadCandidates(plan, env = process.env) {
  const configured = env.TWH_NODE_MIRRORS !== undefined
    ? env.TWH_NODE_MIRRORS.split(',').map(item => item.trim()).filter(Boolean)
    : DEFAULT_NODE_MIRRORS;
  const bases = [];
  for (const base of configured) {
    const versioned = `${normalizeMirrorBase(base)}v${plan.version}/`;
    if (!bases.includes(versioned)) bases.push(versioned);
  }
  const official = plan.url.slice(0, plan.url.lastIndexOf('/') + 1);
  if (!bases.includes(official)) bases.push(official);
  return bases.map(base => ({ base, checksumsURL: `${base}SHASUMS256.txt`, archiveURL: `${base}${plan.filename}` }));
}
function sharedNodeCache(plan, env = process.env) {
  if (env.TWH_NODE_CACHE_DIR === '') return null;
  const root = env.TWH_NODE_CACHE_DIR ? path.resolve(env.TWH_NODE_CACHE_DIR) : path.join(os.homedir(), 'Library/Caches/the-way-here/node');
  return path.join(root, plan.version, plan.arch);
}
export function nodeRuntimeBuildPlan({ arch = process.arch, platform = process.platform } = {}) {
  insist(platform === 'darwin', 'Bundled Node supports macOS only.');
  arch = arch === 3 ? 'arm64' : arch === 1 || arch === 'x86_64' ? 'x64' : arch;
  insist(['arm64', 'x64'].includes(arch), 'Bundled Node requires an explicit arm64 or x64 architecture.');
  const archive = NODE_RUNTIME.archives[arch];
  return { version: NODE_RUNTIME.version, releaseDate: NODE_RUNTIME.releaseDate, lts: NODE_RUNTIME.lts, minimumMacOS: NODE_RUNTIME.minimumMacOS, arch,
    filename: archive.filename, sha256: archive.sha256, url: NODE_RUNTIME.source + archive.filename,
    checksumsURL: NODE_RUNTIME.checksums, cacheRelativePath: `.runtime/cache/node/${NODE_RUNTIME.version}/${arch}`,
    outputRelativePath: `.runtime/package/node/${arch}`, executableRelativePath: 'bin/node',
    packagedRelativePath: 'node/bin/node', files: ['bin/node', 'LICENSE', 'runtime.json'] };
}
export function verifyNodeArchive(bytes, checksums, plan) {
  const entries = checksums.split(/\r?\n/).flatMap(line => { const match = line.match(/^([a-f0-9]{64})\s+\*?([^\s]+)$/); return match && match[2] === plan.filename ? [match[1]] : []; });
  insist(entries.length === 1 && entries[0] === plan.sha256, 'Official Node checksum entry differs from the pinned release.');
  insist(digest(bytes) === plan.sha256, 'Node archive checksum mismatch.');
}
async function noSymlinkParents(target) {
  let current = path.resolve(target);
  while (true) {
    const entry = await lstat(current).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    insist(!entry?.isSymbolicLink(), 'Node runtime paths must not contain symbolic links.');
    const parent = path.dirname(current); if (parent === current) return; current = parent;
  }
}
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { maxBuffer: 160 * 1024 * 1024, ...options });
  insist(result.status === 0, `Node preparation command failed: ${command}: ${result.error?.message || result.stderr?.toString() || result.status}`);
  return result.stdout;
}
function download(url, target) {
  // Mirrors only transport bytes; every download is still verified against the pinned SHA-256.
  run('/usr/bin/curl', ['--fail', '--location', '--proto', '=https', '--proto-redir', '=https', '--tlsv1.2', '--connect-timeout', '15', '--max-time', '180', '--silent', '--show-error', '--output', target, url]);
}
async function exists(target) {
  return Boolean(await lstat(target).catch(error => { if (error.code === 'ENOENT') return null; throw error; }));
}
async function seedFromSharedCache(plan, cache, checksumPath, archivePath, env) {
  const shared = sharedNodeCache(plan, env);
  if (!shared || path.resolve(shared) === path.resolve(cache)) return false;
  const sharedChecksums = path.join(shared, 'SHASUMS256.txt');
  const sharedArchive = path.join(shared, plan.filename);
  if (!(await exists(sharedChecksums)) || !(await exists(sharedArchive))) return false;
  await noSymlinkParents(sharedChecksums);
  await noSymlinkParents(sharedArchive);
  try {
    verifyNodeArchive(await readFile(sharedArchive), await readFile(sharedChecksums, 'utf8'), plan);
  } catch {
    return false;
  }
  await copyFile(sharedChecksums, checksumPath);
  await copyFile(sharedArchive, archivePath);
  return true;
}
async function persistSharedCache(plan, cache, checksumPath, archivePath, env) {
  const shared = sharedNodeCache(plan, env);
  if (!shared || path.resolve(shared) === path.resolve(cache)) return;
  try {
    await noSymlinkParents(shared);
    await mkdir(shared, { recursive: true });
    for (const [source, name] of [[checksumPath, 'SHASUMS256.txt'], [archivePath, plan.filename]]) {
      const target = path.join(shared, name);
      if (await exists(target)) continue;
      const temporary = path.join(shared, `.${name}.${process.pid}.${Date.now()}.tmp`);
      await copyFile(source, temporary);
      await rename(temporary, target);
    }
  } catch { /* Shared cache is best-effort; local cache already holds the verified bytes. */ }
}
export async function prepareNodeRuntime({ studio = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), arch = process.arch, platform = process.platform, env = process.env } = {}) {
  const plan = nodeRuntimeBuildPlan({ arch, platform });
  const cache = path.join(studio, plan.cacheRelativePath), output = path.join(studio, plan.outputRelativePath);
  await noSymlinkParents(cache); await noSymlinkParents(output);
  await mkdir(cache, { recursive: true }); await mkdir(path.dirname(output), { recursive: true });
  const checksumPath = path.join(cache, 'SHASUMS256.txt'), archivePath = path.join(cache, plan.filename);
  await noSymlinkParents(checksumPath); await noSymlinkParents(archivePath);
  if (!(await exists(checksumPath)) || !(await exists(archivePath))) {
    const seeded = await seedFromSharedCache(plan, cache, checksumPath, archivePath, env);
    if (!seeded) {
      const errors = [];
      let downloaded = false;
      for (const candidate of nodeDownloadCandidates(plan, env)) {
        const temporary = await mkdtemp(path.join(cache, '.download-'));
        try {
          const tempChecksums = path.join(temporary, 'SHASUMS256.txt');
          const tempArchive = path.join(temporary, plan.filename);
          download(candidate.checksumsURL, tempChecksums);
          download(candidate.archiveURL, tempArchive);
          verifyNodeArchive(await readFile(tempArchive), await readFile(tempChecksums, 'utf8'), plan);
          await rename(tempChecksums, checksumPath);
          await rename(tempArchive, archivePath);
          downloaded = true;
          break;
        } catch (error) {
          errors.push(`${candidate.base}: ${error.message}`);
        } finally {
          await rm(temporary, { recursive: true, force: true });
        }
      }
      insist(downloaded, `Failed to download verified Node runtime from all sources:\n${errors.join('\n')}`);
    }
  }
  verifyNodeArchive(await readFile(archivePath), await readFile(checksumPath, 'utf8'), plan);
  await persistSharedCache(plan, cache, checksumPath, archivePath, env);
  const staging = await mkdtemp(path.join(path.dirname(output), '.node-'));
  try {
    const prefix = `node-v${plan.version}-darwin-${plan.arch}`;
    // Extract exact regular-file payloads to stdout; never unpack archive directories,
    // symlinks, npm, headers, or arbitrary archive paths into the application.
    const binary = run('/usr/bin/tar', ['-xOf', archivePath, `${prefix}/bin/node`]);
    const license = run('/usr/bin/tar', ['-xOf', archivePath, `${prefix}/LICENSE`]);
    insist(binary.length > 1024 * 1024 && license.toString('utf8').includes('Node.js'), 'Official Node payload or license is missing.');
    await mkdir(path.join(staging, 'bin')); await writeFile(path.join(staging, 'bin/node'), binary, { mode: 0o755 });
    await writeFile(path.join(staging, 'LICENSE'), license);
    const architectures = run('/usr/bin/lipo', ['-archs', path.join(staging, 'bin/node')], { encoding: 'utf8' }).trim();
    insist(architectures === (plan.arch === 'x64' ? 'x86_64' : 'arm64'), 'Node Mach-O architecture does not match its build plan.');
    const metadata = { ...plan, unsignedExecutableSHA256: digest(binary), licenseSHA256: digest(license) };
    await writeFile(path.join(staging, 'runtime.json'), JSON.stringify(metadata, null, 2) + '\n');
    await rm(output, { recursive: true, force: true }); await rename(staging, output);
    return { plan, directory: output, executable: path.join(output, 'bin/node'), metadata };
  } finally { await rm(staging, { recursive: true, force: true }); }
}
export async function preparePackagedNode(context) {
  const prepared = await prepareNodeRuntime({ studio: context.packager.projectDir, arch: context.arch, platform: context.electronPlatformName });
  const resources = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents/Resources');
  const target = path.join(resources, 'node'); await noSymlinkParents(target);
  await rm(target, { recursive: true, force: true });
  await mkdir(path.join(target, 'bin'), { recursive: true });
  for (const file of prepared.plan.files) { const destination = path.join(target, file); await noSymlinkParents(destination); await copyFile(path.join(prepared.directory, file), destination); }
  await chmod(path.join(target, 'bin/node'), 0o755);
  return path.join(target, 'bin/node');
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const index = process.argv.indexOf('--arch');
  const options = { arch: index < 0 ? process.arch : process.argv[index + 1] };
  if (process.argv.includes('--plan')) console.log(JSON.stringify(nodeRuntimeBuildPlan(options), null, 2));
  else { const result = await prepareNodeRuntime(options); console.log(JSON.stringify({ directory: result.directory, version: result.plan.version, arch: result.plan.arch })); }
}
