# Wiki 影响矩阵

每次日记、对话材料或来源材料进入 wiki 时，都要使用这张矩阵。目的不是强行更新每一层，而是明确检查每一层，避免只更新最显眼的页面。

每一层都先判断新材料是既有页面的新进展，还是一个现有页面都没有回答的问题。判断标准见 `knowledge-engine/skills/common/filing-rules.md` 的「新页还是旧页」。`new` 表示这一层新建页面，`update` 表示更新既有页面。

| 层级 | 状态 | 证据问题 | 标为 new 或 update 时的动作 |
|---|---|---|---|
| 个人主线 | new/update/link-only/no-op/defer | 这份材料是否改变长期自我叙事、身份感、野心、旧伤、家庭线或想要的人生方向，或者开始了一条新的长期主线？ | 使用 `knowledge-engine/skills/build/life-review/SKILL.md`，加载 `knowledge-engine/skills/build/life-review/references/personal-line.md` |
| 人生阶段 | new/update/link-only/no-op/defer | 这份材料是某个既有阶段在时间线、核心经历、认知升级、遗憾、重来规则或后续影响上的新进展，还是一个新阶段的开始？ | 使用 `knowledge-engine/skills/build/life-review/SKILL.md`，加载 `knowledge-engine/skills/build/life-review/references/life-stage.md` |
| 反复循环 | new/update/link-only/no-op/defer | 这份材料是否重复了某个触发 -> 反应 -> 代价 -> 修正的模式，或者出现了一个结构不同的新循环？ | 使用 `knowledge-engine/skills/build/life-review/SKILL.md`，加载 `knowledge-engine/skills/build/life-review/references/recurring-cycle.md` |
| 思维模型 | new/update/link-only/no-op/defer | 这份材料是否形成、验证、限制或推翻了一个可复用的判断机制？ | 使用 `knowledge-engine/skills/build/life-review/SKILL.md`，加载 `knowledge-engine/skills/build/life-review/references/thinking-model.md` |
| 现实系统 | new/update/link-only/no-op/defer | 这份材料是否改变家庭、职业、身体、资产、注意力、表达、城市、时间或风险管理系统，或者出现了现有页面都没覆盖的系统？ | 使用 `knowledge-engine/skills/build/life-experience/SKILL.md` 的“现实系统”流程 |
| 事件/决策 | new/update/link-only/no-op/defer | 这份材料是否出现高杠杆的新事件或决策（包括进行中的），还是既有事件或决策的新进展、验证或修正？ | 使用 `knowledge-engine/skills/build/life-review/SKILL.md`，加载 `knowledge-engine/skills/build/life-review/references/event-decision.md` |
| 人物与关系 | new/update/link-only/no-op/defer | 材料里出现的人物有没有新的原话、新的动作，或与用户关系上的变化？出现新人物、新别名，或已有的人物页还没收进这次的原话和动作，都算。 | 使用 `knowledge-engine/skills/build/people/SKILL.md` |
| 城市、组织与地点 | new/update/link-only/no-op/defer | 是否出现新的城市、组织、项目或地点，或者既有的获得了新的证据或现实功能？ | 使用 `knowledge-engine/skills/build/life-experience/SKILL.md` |
| 状态追踪 | new/update/link-only/no-op/defer | 这份材料是否显示优化、劣化、稳定或证据不足？ | 使用 `knowledge-engine/skills/build/state-tracking/SKILL.md` |
| 来源索引 | new/update/link-only/no-op/defer | 来源数量、代表条目、生成索引或导航是否发生变化？ | 使用 `knowledge-engine/skills/build/wiki-build/SKILL.md`，加载 `knowledge-engine/skills/build/wiki-build/references/source-index.md` |
| 公共导航 | new/update/link-only/no-op/defer | 总入口、wiki index、维护规则或日志是否需要反映本次覆盖变化？ | 使用 `knowledge-engine/skills/build/wiki-build/SKILL.md` 的“公共导航职责”流程 |
| 金句集锦 | new/update/link-only/no-op/defer | 是否出现用户明确认可、值得原样保存，或能用一句话唤回个人判断与动作的表达？ | 使用 `knowledge-engine/skills/build/life-review/SKILL.md`，加载 `knowledge-engine/skills/build/life-review/references/quote-collection.md` |
| 近况对话 | new/update/link-only/no-op/defer | 这份材料是否包含当前想法、状态、关系时刻或自我模型，值得用有洞见、像朋友一样的回信回应？ | 使用 `knowledge-engine/skills/build/companion-reflection/SKILL.md` |

## 最小运行日志

有实质 ingest 时，在 `wiki/log.md` 末尾追加一条（条目写法见 build-wiki 的「构建日志」），用下面的行总结矩阵：

```markdown
- 影响矩阵：personal-line=update, life-stage=link-only, cycle=no-op,
  thinking-model=update, system=update, event=link-only, people=update,
  experience=no-op, state=update, index=update, public-navigation=link-only,
  quote-collection=update, companion=update.
```

## defer 规则

遇到以下情况时用 `defer`，不要猜：

- 来源指向一个新的事件、阶段或循环，但分量还不清楚；
- 拆分或重写既有页面需要读取本次范围之外的来源；
- 某个人物可能值得建页，但目前只出现一次；
- 用户原句看起来重要，但意图或含义仍暧昧；
- 更新综合页需要调和互相冲突的证据。
