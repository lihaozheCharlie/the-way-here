import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

// 演示库里没有梦：梦要跑模型才长得出来。走查前往隔离工作区里放一个做完的梦和一条收藏的洞察，
// 梦境列表、梦的详情、进度、已收藏的洞察这四页才看得到有东西的样子。只写进临时副本，不碰检出自带的 vault/。
export const DREAM_ID = '6f1c2a54-0b7e-4c3a-9d21-5a8e7b4c1d90';

const check = (verdict, text, evidence = []) => ({ verdict, text, evidence });
const step = (horizon, date, possibility, review) => ({ horizon, date, possibility, condition: '', basis: [], review });
const point = {
  source: { kind: 'life-stage', pageId: 'wiki/03 人生轨迹/阶段/大学：从参与者到承担者' },
  title: '如果大学换了一个专业', decisionAt: { earliest: '2013-09-01', latest: '2017-06-15' },
  actualChoice: '读了工科', aftermath: '毕业后做工程', alternatives: ['转去读设计', '休学一年再做决定'], horizon: 'now',
};
const report = {
  decision: '如果大学换了一个专业', summary: '换专业意味着更慢的起步和更多自己补的课；坚持下来的话，做作品的时间会提前，但稳定感来得更晚。', verification: 'reviewed',
  actualPath: check('supported', '读完工科，毕业后做工程。'), actualTimeline: [{ date: '2017-06-15', finding: check('supported', '毕业。') }],
  unchanged: '和当时的朋友一直有联系。', changed: '对自己的判断更有把握。',
  takeaways: ['比起选哪一条路，我更在意能不能持续做一件自己的事。', '当年真正怕的不是选错，是没有可以回头的余地。'],
  comparison: [{ dimension: '工作', actual: '工程师', branches: [{ id: 'design', text: '设计工作室' }, { id: 'gap', text: '先做一段兼职' }] }],
  backtest: [{ claim: '会离开熟悉的城市。', review: check('supported', '毕业后来到了新的城市。') }, { claim: '会放弃作品。', review: check('contradicted', '作品一直在做。') }],
  branchLimitReason: '资料只够支撑两条路。',
  branches: [
    { id: 'design', title: '转去读设计', intervention: '转去读设计', status: 'reviewed', gaps: ['学费那一段没有记录。'], timeline: [
      step('1 年后', '2014-06-01', '在一家小工作室实习。', check('supported', '日记里提到过实习。')),
      step('3 年后', '2016-06-01', '成了初级设计师。', check('partial', '只有零散的记录。')),
      step('现在', '2026-06-01', '有自己的小工作室。', check('unknown', '没有可以核对的记录。')),
    ] },
    { id: 'gap', title: '休学一年', intervention: '休学一年再做决定', status: 'reviewed', gaps: [], timeline: [
      step('1 年后', '2014-06-01', '一边兼职一边想清楚。', check('contradicted', '那一年其实在学校。')),
    ] },
  ],
};
const run = { id: DREAM_ID, knowledgeBaseId: 'demo', point, runtimeId: 'codex', model: 'fixture', status: 'ready', createdAt: '2026-12-10T08:00:00.000Z', finishedAt: '2026-12-10T09:00:00.000Z', until: '2026-06-01', report };

export async function seedDream(root) {
  const library = path.join(root, 'vault/demo/dreams');
  await mkdir(path.join(library, DREAM_ID), { recursive: true });
  await writeFile(path.join(library, DREAM_ID, 'state.json'), JSON.stringify({ version: 1, run, fingerprint: '', effort: 'medium', config: { knowledgeBaseId: 'demo' } }));
  await writeFile(path.join(library, 'collection.json'), JSON.stringify({ descriptions: {}, discovered: [], favorites: [DREAM_ID], pointPreferences: {}, insights: [
    { runId: DREAM_ID, key: 0, text: report.takeaways[0], savedAt: '2026-12-10T10:00:00.000Z' },
    { runId: DREAM_ID, key: 1, text: report.takeaways[1], savedAt: '2026-12-10T10:00:00.000Z' },
  ] }));
}
