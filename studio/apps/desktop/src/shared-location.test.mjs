import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { sharedLocationDestination } from './shared-location.mjs';

const documents = '/anonymous/Library/Mobile Documents/iCloud~com~thewayhere~shared/Documents';

test('opening from the shared location accepts only a folder directly inside its Documents', () => {
  for (const name of ['我的生活', 'The Way Here']) {
    assert.equal(sharedLocationDestination(path.join(documents, name), documents), path.join(documents, name));
    assert.equal(sharedLocationDestination(`${path.join(documents, name)}/`, documents), path.join(documents, name));
  }
  // The check reads the resolved path, so a detour that comes back is a direct child too.
  const around = `${path.join(documents, 'The Way Here')}/../我的生活`;
  assert.equal(sharedLocationDestination(around, documents), path.join(documents, '我的生活'));
});

test('opening from the shared location refuses every other path and payload', () => {
  const folder = path.join(documents, '我的生活');
  const elsewhere = '/anonymous/Library/Mobile Documents/com~apple~CloudDocs/The Way Here';
  for (const refused of [
    documents, path.dirname(documents), '/etc', elsewhere, path.join(elsewhere, '我的生活'),
    path.join(folder, 'app'), path.join(folder, '..'), path.join(documents, '..', '..', '我的生活'),
    '我的生活', '', ' ', null, undefined, 42, { destination: folder }, [folder], `${folder}\0/..`,
  ]) {
    assert.equal(sharedLocationDestination(refused, documents), '', `accepted: ${String(refused)}`);
  }
});
