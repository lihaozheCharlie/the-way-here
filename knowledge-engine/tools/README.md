# 知识库规则文件

`update_obsidian_tags.py`、`diary_entity_audit.py` 和 `diary_entity_deep_audit.py` 会按人物、地点和人生阶段推导标签、日期和实体索引。这些名字和日期属于每个知识库，不随工具分发。需要这类推导的库自己提供一个 JSON 规则文件。

完整的字段示例见 `rules.example.json`，示例里的人物、地点和日期都是虚构的。

## 配置步骤

1. 在知识库根目录（和 `wiki`、`sources` 并列）新建 `knowledge-engine.rules.json`。复制 `rules.example.json`，再改成自己的内容。文件名可以自定。
2. 在 `the-way-here.config.yaml` 里，给这个知识库的 `paths` 加一个 `rules`，值是相对内容根的路径：

   ```yaml
   knowledgeBases:
     personal:
       paths:
         wiki: vault/personal/wiki
         sources: vault/personal/sources
         rules: vault/personal/knowledge-engine.rules.json
   ```

3. 从仓库根运行一次工具，确认没有报错：

   ```bash
   THE_WAY_HERE_KNOWLEDGE_BASE=personal python3 knowledge-engine/tools/update_obsidian_tags.py
   ```

`rules` 只在知识库自己的 `paths` 下生效，写在根配置 `paths` 下的会被忽略。路径不能超出内容根。

## 字段

所有字段都可以省略，省略的字段按空值处理。规则文件里有不认识的字段、形状不对的值，或者无法编译的正则时，工具报错退出，不改写任何页面。

### `update_obsidian_tags.py`

| 字段 | 形状 | 用途 |
| --- | --- | --- |
| `link_tags` | 对象，链接目标名到标签 | 原始笔记里的 `[[链接]]`，目标最后一段是键时，给这篇笔记加上对应的标签 |
| `stage_ranges` | 对象，阶段页名到 `[起, 止]` 日期 | 页面正文链接到某个阶段页时，页面的 `Start` 和 `end` 取这个范围 |
| `city_names` | 字符串数组 | 页面正文链接到这些名字时，把它们写进页面的 `location` |
| `event_decision_pages` | 页面名数组 | `03 关键事件与决策/` 下既是事件又是决策的页面，它们同时得到事件标签和决策标签 |
| `dialogue_dates` | 日期数组 | `13 金句集锦/` 的页面正文提到这些日期时，`source` 里加上 `user dialogue <日期>` |

### `diary_entity_audit.py`

生成 `wiki/08 来源索引/日记实体抽取索引.md`。

| 字段 | 形状 | 用途 |
| --- | --- | --- |
| `city_terms` | 字符串数组 | 记入“城市与地点候选”的词 |
| `org_project_terms` | 字符串数组 | 记入“组织与项目候选”的词 |
| `lowercase_aliases` | 字符串数组 | 两到四个小写字母的昵称，例如姓名首字母，记入“待复核人物候选” |
| `stop_names` | 字符串数组 | 不当作人物候选，也不当作链接目标的名字 |

### `diary_entity_deep_audit.py`

生成 `wiki/08 来源索引/逐篇日记实体索引.md` 和 `同学与同辈实体索引.md`。

| 字段 | 形状 | 用途 |
| --- | --- | --- |
| `known_people` | 字符串数组 | 已知人物，日记里出现就按 `known_relations` 归类 |
| `known_relations` | 对象，人名到关系 | 每个人物的分类，例如 `同学/室友`。没有写的人归入“人物” |
| `city_terms` | 字符串数组 | 记入“城市地点”的词 |
| `org_terms` | 字符串数组 | 记入“组织项目”的词 |
| `public_terms` | 字符串数组 | 记入“公共人物”的词 |
| `relation_rules` | `[类别, 正则]` 的数组 | 按称呼从日记里找人物候选。正则必须带 `name` 分组。类别是 `学长学姐` 或 `老师` 时，命中的人名后面加上 `学长` 或 `老师` |
| `stop` | 字符串数组 | 不收录的名字，用来挡住 `relation_rules` 的误命中 |
| `display_aliases` | 对象，别名到显示名 | 同学与同辈索引里用显示名代替原名 |
| `single_name_contexts` | 对象，单字名到上下文词 | 单字名字只在写成 `[[名字]]` 时算命中。这里给了上下文词，并且这个词和名字出现在同一行时，也算命中 |

## 没有规则文件时

没有声明 `rules` 的库，这三个工具照常运行：

- 按目录和文件名推导标签和类型。
- 从来源文件名和日志条目推导日期，保留页面自己写的 `Start` 和 `end`。
- 日记实体索引只收已有的实体人物、带称呼的人物候选、frontmatter 里的实体和 `[[链接]]`。

工具不推断人物、城市、组织和阶段。推不出日期的页面不填日期，`Start` 和 `end` 留空。

`diary_entity_audit.py` 用的中文姓氏表和按称呼找人物的通用正则（老师、学长、同学等）留在工具里，不需要配置。
