import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setAppearance, setLocale, t } from './locale.mjs';

const main = readFileSync(new URL('./main.mjs', import.meta.url), 'utf8');
/** The template main.mjs really hands to t(), looked up by a fragment of its text. Copying the
 * template into this file is how a test once checked a wording the app never used. */
function dialog(fragment) {
  const source = main.match(new RegExp(`\\bt\\('([^'\\n]*${fragment}[^'\\n]*)'\\s*,`))?.[1];
  assert.ok(source, `no t() call in main.mjs contains: ${fragment}`);
  return new Function(`return '${source}'`)();
}

const destination = '/Users/demo/Library/Mobile Documents/The Way Here';

test('migration dialogs fill destination and summary into the English copy', () => {
  setLocale('en');
  try {
    assert.equal(t(dialog('将移动：'), { destination, summary: 'demo library · 12 records' }),
      `Destination: ${destination}\n\nMoving:\ndemo library · 12 records\n\nStaying put: other libraries, the demo library, conversation history, task snapshots, recording caches, and AI configuration.`);
    // 这句话指着界面上的按钮，两种外观叫法不一样（笔记本 / 知识库），英文各自都要有。
    const copied = `Content was copied to ${destination}. The app will restart to use the new location. The original folder is kept as a recovery copy. To maintain this library from another Mac as well, choose “Open an existing library” when creating a library there and pick the same folder.`;
    setAppearance('book');
    assert.equal(t(dialog('新建笔记本时选择'), { destination }), copied);
    setAppearance('default');
    assert.equal(t(dialog('新建知识库时选择'), { destination }), copied);
  } finally { setLocale('zh'); setAppearance('default'); }
});

test('opening a folder another Mac used fills its destination and summary', () => {
  setLocale('en');
  try {
    assert.equal(t(dialog('将打开：'), { destination, summary: '我的生活\ndemo library（already open on this Mac）' }),
      `Location: ${destination}\n\nOpening:\n我的生活\ndemo library（already open on this Mac）\n\nConversation history, task records, and preferences stay separate on each Mac; they do not travel with the folder.`);
  } finally { setLocale('zh'); }
});
