import { cp, mkdir, rm, realpath, readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

export async function packageKnowledge(studio) {
  const destination = path.join(studio, '.runtime/package/workspace-template');
  await rm(destination, {recursive:true, force:true});
  await mkdir(destination, {recursive:true});
  await cp(path.join(studio, '../AGENTS.md'), path.join(destination, 'AGENTS.md'));
  await cp(path.join(studio, '../knowledge-engine'), path.join(destination, 'knowledge-engine'), {
    recursive:true,
    filter: (source) => !['__pycache__','.DS_Store','.git'].includes(path.basename(source)) && !source.endsWith('.pyc'),
  });
  // The Web demo is the only authoritative demo dataset, including photo/bill sidecars.
  await cp(path.join(studio, '../vault/demo'), path.join(destination, 'demo'), { recursive:true, verbatimSymlinks:true, filter:source => !['.DS_Store','__pycache__','.runtime'].includes(path.basename(source)) });
  // uv supplies a relocatable CPython distribution; consumers need no developer tools.
  const uv = process.env.TWH_UV || 'uv';
  const execUv = args => spawnSync(uv, args, { encoding:'utf8' });
  function run(args) {
    const result = execUv(args);
    if (result.status !== 0) throw new Error(`Python packaging failed: ${result.stderr || result.error}`);
    return result.stdout.trim();
  }
  // Reuse the already-installed managed CPython without hitting the network.
  let found = execUv(['python', 'find', '--managed-python', '3.12.13']);
  if (found.status !== 0) {
    run(['python', 'install', '3.12.13']);
    found = execUv(['python', 'find', '--managed-python', '3.12.13']);
    if (found.status !== 0) throw new Error(`Python packaging failed: ${found.stderr || found.error}`);
  }
  const binary = await realpath(found.stdout.trim());
  const python = path.join(studio, '.runtime/package/python');
  await rm(python, {recursive:true, force:true});
  await cp(path.resolve(binary,'../..'), python, {recursive:true, verbatimSymlinks:true});
  // The knowledge tools are headless. CPython's optional Tk GUI library uses
  // NSWindowDidOrderOnScreenNotification, which is not a public AppKit API.
  // Remove the unused GUI subsystem instead of rewriting its private API name.
  for (const relative of ['lib/libtcl9tk9.0.dylib','lib/libtcl9.0.dylib','lib/tcl9','lib/tcl9.0','lib/tk9.0','lib/itcl4.3.5','lib/thread3.0.4','lib/python3.12/tkinter','lib/python3.12/idlelib']) {
    await rm(path.join(python,relative),{recursive:true,force:true});
  }
  const extensions=path.join(python,'lib/python3.12/lib-dynload');
  for (const file of await readdir(extensions)) if (file.startsWith('_tkinter.')) await rm(path.join(extensions,file));
  // Prefer local uv cache, then a domestic PyPI mirror, before reaching PyPI directly.
  const pipBase = ['pip', 'install', '--python', path.join(python, 'bin/python3'), '--target', path.join(python, 'lib/python3.12/site-packages'), '--no-deps', 'PyYAML==6.0.3'];
  const mirrorIndex = process.env.TWH_PYPI_INDEX_URL || 'https://pypi.tuna.tsinghua.edu.cn/simple';
  const pipAttempts = [
    [...pipBase, '--offline'],
    [...pipBase, '--index-url', mirrorIndex],
    pipBase,
  ];
  let pipResult;
  for (const args of pipAttempts) {
    pipResult = execUv(args);
    if (pipResult.status === 0) break;
  }
  if (pipResult.status !== 0) throw new Error(`Python packaging failed: ${pipResult.stderr || pipResult.error}`);
  const check = spawnSync(path.join(python,'bin/python3'), ['-I','-c','import yaml; print(yaml.__version__)'], {encoding:'utf8',env:{PATH:'/usr/bin:/bin'}});
  if (check.status !== 0 || check.stdout.trim() !== '6.0.3') throw new Error('Bundled Python is not self-contained');
}
