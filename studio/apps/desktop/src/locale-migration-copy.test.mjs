import test from 'node:test';
import assert from 'node:assert/strict';
import { setLocale, t } from './locale.mjs';

test('migration dialogs fill destination and summary into the English copy',()=>{
  const destination='/Users/demo/Library/Mobile Documents/The Way Here';
  setLocale('en');
  assert.equal(t('目标位置：{destination}\n\n将移动：\n{summary}\n\n保持不动：其他知识库、演示知识库、对话历史、任务快照、录音缓存与 AI 配置。',{destination,summary:'demo library · 12 records'}),
    `Destination: ${destination}\n\nMoving:\ndemo library · 12 records\n\nStaying put: other libraries, the demo library, conversation history, task snapshots, recording caches, and AI configuration.`);
  assert.equal(t('内容已复制到 {destination}，应用将重启以启用新位置。原目录保留为恢复副本。在另一台 Mac 上新建知识库时选择“打开已有知识库”，再选同一个文件夹，即可一起维护它。',{destination}),
    `Content was copied to ${destination}. The app will restart to use the new location. The original folder is kept as a recovery copy. To maintain this library from another Mac as well, choose “Open an existing library” when creating a library there and pick the same folder.`);
});

test('opening a folder another Mac used fills its destination and summary',()=>{
  const destination='/Users/demo/Library/Mobile Documents/The Way Here';
  setLocale('en');
  assert.equal(t('位置：{destination}\n\n将打开：\n{summary}\n\n对话历史、任务记录和偏好设置在每台 Mac 上各自独立，不随文件夹移动。',{destination,summary:'我的生活\ndemo library（already open on this Mac）'}),
    `Location: ${destination}\n\nOpening:\n我的生活\ndemo library（already open on this Mac）\n\nConversation history, task records, and preferences stay separate on each Mac; they do not travel with the folder.`);
});
