import test from 'node:test';
import assert from 'node:assert/strict';
import { setLocale, t } from './locale.mjs';

test('migration dialogs fill destination and summary into the English copy',()=>{
  const destination='/Users/demo/Library/Mobile Documents/The Way Here';
  setLocale('en');
  assert.equal(t('目标位置：{destination}\n\n将移动：\n{summary}\n\n保持不动：演示知识库、任务快照、做梦产物、录音缓存与 AI 配置。',{destination,summary:'demo library · 12 records'}),
    `Destination: ${destination}\n\nMoving:\ndemo library · 12 records\n\nStaying put: the demo library, task snapshots, dream artifacts, recording caches, and AI configuration.`);
  assert.equal(t('内容已复制到 {destination}，应用将重启以启用新位置。原目录保留为恢复副本。',{destination}),
    `Content was copied to ${destination}. The app will restart to use the new location. The original folder is kept as a recovery copy.`);
});
