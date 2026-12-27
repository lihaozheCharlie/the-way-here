import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { icloudSyncStatus, NotInSharedLocationError } from './icloud-sync.mjs';

const documents = '/anonymous/Library/Mobile Documents/iCloud~com~thewayhere~shared/Documents';
const folder = path.join(documents, 'The Way Here');
const counts = { total: 1245, uploaded: 1244, uploading: 1, pending: 0, notSynced: 0, unreadable: 0 };

/** A stand-in for the native helper: a script that answers what `body` prints. */
async function helper(body) {
  const directory = await mkdtemp(path.join(tmpdir(), 'twh-icloud-sync-'));
  const binary = path.join(directory, 'helper');
  await writeFile(binary, `#!/usr/bin/env node\n${body}\n`);
  await chmod(binary, 0o755);
  return { binary, cleanup: () => rm(directory, { recursive: true, force: true }) };
}

test('reads the one JSON line the native helper prints', async () => {
  const { binary, cleanup } = await helper(`console.log(JSON.stringify(${JSON.stringify(counts)}))`);
  try { assert.deepEqual(await icloudSyncStatus(binary, documents, folder), counts); } finally { await cleanup(); }
});

test('hands the helper the resolved folder, directly inside the shared location and nothing else', async () => {
  // The answer carries the folder the helper was given, so the test sees the argument the page named.
  const answer = { folder, total: 1, uploaded: 1, uploading: 0, pending: 0, notSynced: 0, unreadable: 0 };
  const { binary, cleanup } = await helper("console.log(JSON.stringify({ folder: process.argv[2], total: 1, uploaded: 1, uploading: 0, pending: 0, notSynced: 0, unreadable: 0 }))");
  try {
    assert.deepEqual(await icloudSyncStatus(binary, documents, `${folder}/`), answer);
    for (const refused of [documents, path.dirname(documents), '/etc', path.join(folder, 'vault'), path.join(documents, '..', '..', 'elsewhere'), '', undefined, null, 42, { directory: folder }]) {
      await assert.rejects(icloudSyncStatus(binary, documents, refused), NotInSharedLocationError, `accepted: ${String(refused)}`);
    }
  } finally { await cleanup(); }
});

test('refuses an answer that is not a count, and a helper that fails', async () => {
  for (const body of [
    "console.log('not json')",
    "console.log(JSON.stringify({ error: 'cannot read /anonymous' })); process.exit(2)",
    "console.log(JSON.stringify({ total: 'many', uploaded: 0 }))",
  ]) {
    const { binary, cleanup } = await helper(body);
    try { await assert.rejects(icloudSyncStatus(binary, documents, folder), (error) => !(error instanceof NotInSharedLocationError)); } finally { await cleanup(); }
  }
});
