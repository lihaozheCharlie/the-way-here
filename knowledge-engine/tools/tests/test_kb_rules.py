"""规则文件：人物、地点、阶段日期这类个人数据由每个知识库自己提供，共享工具不再内置。

全部用临时工作区里的虚构内容，不读写任何真实知识文件。
"""
from __future__ import annotations

import ast
import json
import unittest
from pathlib import Path
from typing import Any

from support import PROJECT, RULES_FILE, ToolWorkspace


TOOLS = ("update_obsidian_tags.py", "diary_entity_audit.py", "diary_entity_deep_audit.py")
AUDIT_TOOLS = ("diary_entity_audit.py", "diary_entity_deep_audit.py")
# 这些位置的页面以前拿工具里写死的默认日期。
UNDATED_PAGES = ("index", "10 时间线/人生时间线", "09 思维模型/先看结构", "05 人物关系图谱/同路人")
GENERATED_PAGES = (
    "wiki/08 来源索引/日记实体抽取索引.md",
    "wiki/08 来源索引/逐篇日记实体索引.md",
    "wiki/08 来源索引/同学与同辈实体索引.md",
)
DIARY_TEXT = (
    "---\ntags:\n  - 实体/甲\n---\n# 第一篇\n\n"
    "丁同事在戊市推进己项目，引用了癸教授的说法。\n"
    "室友辛也支持。尹寅同学也来了，尹丑同学先走了。\n"
    "ab 负责己项目的账单。\n"
    "李同学来过。张同学也来过。\n"
)
TAG_RULES: dict[str, Any] = {
    "link_tags": {"乙哥": "实体/乙哥", "读书索引": "索引/读书"},
    "stage_ranges": {"学生阶段": ["2013-09-01", "2017-06-15"]},
    "city_names": ["丙市"],
    "event_decision_pages": ["07 决定去丙市"],
    "dialogue_dates": ["2020-05-06"],
}
AUDIT_RULES: dict[str, Any] = {
    "diary_audit": {
        "city_terms": ["戊市"],
        "org_project_terms": ["己项目"],
        "lowercase_aliases": ["ab"],
        "stop_names": ["张同学"],
    },
    "diary_deep_audit": {
        "known_people": ["丁同事", "辛"],
        "known_relations": {"丁同事": "同学/同事", "辛": "室友"},
        "city_terms": ["戊市"],
        "org_terms": ["己项目"],
        "public_terms": ["癸教授"],
        "relation_rules": [["同学", r"(?P<name>[一-龥]{1,4})同学"]],
        "stop": ["尹丑"],
        "display_aliases": {"丁同事": "小丁"},
        "single_name_contexts": {"辛": "室友"},
    },
}


def write_diaries(work: ToolWorkspace) -> None:
    work.write("sources/日记/2020-01-02 第一篇.md", DIARY_TEXT)
    work.write("sources/日记/2020-03-04 第二篇.md", "# 第二篇\n\n丁同事又提到了戊市。\n")


class TagToolWithoutRules(unittest.TestCase):
    def test_pages_without_date_evidence_stay_undated(self):
        work = ToolWorkspace(self)
        for name in UNDATED_PAGES:
            work.write(f"wiki/{name}.md", f"# {Path(name).name}\n\n没有日期线索的页面。\n")
        work.write("sources/2022-02-08 到新城市上班.md", "# 到新城市上班\n\n虚构日记。\n")
        work.write(
            "wiki/03 关键事件与决策/01 搬到新城市.md",
            "# 搬到新城市\n\n见 [[sources/2022-02-08 到新城市上班|记录]]。\n",
        )
        first = work.run("update_obsidian_tags.py")
        second = work.run("update_obsidian_tags.py")
        self.assertEqual((first.returncode, second.returncode), (0, 0), first.stderr + second.stderr)
        self.assertIn("updated=0", second.stdout)
        for name in UNDATED_PAGES:
            with self.subTest(page=name):
                data = work.frontmatter(f"wiki/{name}.md")
                self.assertIsNone(data["Start"])
                self.assertIsNone(data["end"])
        # 有来源日期的页面照样得到日期。
        dated = work.frontmatter("wiki/03 关键事件与决策/01 搬到新城市.md")
        self.assertEqual((dated["Start"], dated["end"]), ("2022-02-08", "2022-02-08"))

    def test_a_hand_written_start_is_kept_when_the_end_is_unknown(self):
        work = ToolWorkspace(self)
        work.write("wiki/10 时间线/人生时间线.md", "---\nStart: 2020-01-01\n---\n# 人生时间线\n\n阶段还在继续。\n")
        result = work.run("update_obsidian_tags.py")
        self.assertEqual(result.returncode, 0, result.stderr)
        data = work.frontmatter("wiki/10 时间线/人生时间线.md")
        self.assertEqual((data["Start"], data["end"]), ("2020-01-01", None))

    def test_links_and_cities_add_nothing_personal(self):
        # 旧版工具自带城市表和链接标签表；现在没有规则文件，链接和城市都不推导。
        work = ToolWorkspace(self)
        work.write("原始知识库/日记/2020-01-02 旧笔记.md", "# 旧笔记\n\n在 [[庚市]] 见到 [[日记索引]] 里的人。\n")
        work.write("wiki/01 个人主线/迁移.md", "# 迁移\n\n后来搬到 [[庚市]]。\n")
        result = work.run("update_obsidian_tags.py")
        self.assertEqual(result.returncode, 0, result.stderr)
        raw_tags = work.frontmatter("原始知识库/日记/2020-01-02 旧笔记.md")["tags"]
        self.assertEqual(raw_tags, ["日记/", "来源/原始知识库", "类型/日记"])
        self.assertEqual(work.frontmatter("wiki/01 个人主线/迁移.md")["location"], [])


class TagToolWithRules(unittest.TestCase):
    def setUp(self):
        self.work = ToolWorkspace(self)
        self.work.set_rules(TAG_RULES)

    def test_links_stages_and_cities_drive_tags_dates_and_locations(self):
        self.work.write("原始知识库/读书笔记/乙书.md", "# 乙书\n\n[[乙哥]] 推荐的书，见 [[读书索引]]。\n")
        self.work.write("wiki/01 个人主线/求学.md", "# 求学\n\n[[学生阶段]] 时住在 [[丙市]]。\n")
        result = self.work.run("update_obsidian_tags.py")
        self.assertEqual(result.returncode, 0, result.stderr)
        raw_tags = self.work.frontmatter("原始知识库/读书笔记/乙书.md")["tags"]
        self.assertIn("实体/乙哥", raw_tags)
        self.assertIn("索引/读书", raw_tags)
        page = self.work.frontmatter("wiki/01 个人主线/求学.md")
        self.assertEqual((page["Start"], page["end"], page["location"]), ("2013-09-01", "2017-06-15", ["丙市"]))

    def test_a_page_can_be_both_event_and_decision(self):
        self.work.write("wiki/03 关键事件与决策/07 决定去丙市.md", "# 决定去丙市\n\n一次既发生又需要选择的事。\n")
        result = self.work.run("update_obsidian_tags.py")
        self.assertEqual(result.returncode, 0, result.stderr)
        page = self.work.frontmatter("wiki/03 关键事件与决策/07 决定去丙市.md")
        self.assertEqual(page["type"], "event")
        for tag in ("wiki/事件", "类型/事件", "wiki/决策", "类型/决策", "决策/决定去丙市"):
            self.assertIn(tag, page["tags"])

    def test_a_dialogue_date_becomes_a_source_of_quote_pages(self):
        self.work.write("wiki/13 金句集锦/金句集锦.md", "# 金句集锦\n\n- 2020-05-06 的对话里说过一句话。\n")
        result = self.work.run("update_obsidian_tags.py")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("user dialogue 2020-05-06", self.work.frontmatter("wiki/13 金句集锦/金句集锦.md")["source"])


class AuditToolsWithoutRules(unittest.TestCase):
    def test_only_links_and_frontmatter_entities_are_extracted(self):
        work = ToolWorkspace(self)
        work.write("sources/日记/第一篇.md", DIARY_TEXT)
        for script in AUDIT_TOOLS:
            result = work.run(script, "--write")
            self.assertEqual(result.returncode, 0, result.stderr)
        deep = work.read(GENERATED_PAGES[1])
        self.assertIn("frontmatter实体: 甲", deep)
        for personal in ("丁同事", "戊市", "己项目", "癸教授", "尹寅", "辛"):
            self.assertNotIn(personal, deep)
        index = work.read(GENERATED_PAGES[0])
        for row in ("| 戊市 |", "| 己项目 |", "| ab |"):
            self.assertNotIn(row, index)
        for page in GENERATED_PAGES:
            with self.subTest(page=page):
                data = work.frontmatter(page)
                self.assertIsNone(data["Start"])
                self.assertIsNone(data["end"])


class AuditToolsWithRules(unittest.TestCase):
    def test_rules_drive_both_indexes_and_dates_come_from_the_diaries(self):
        work = ToolWorkspace(self)
        work.set_rules(AUDIT_RULES)
        write_diaries(work)
        for script in AUDIT_TOOLS:
            written = work.run(script, "--write")
            self.assertEqual(written.returncode, 0, written.stderr)
            checked = work.run(script, "--check")
            self.assertEqual(checked.returncode, 0, checked.stdout + checked.stderr)
        deep = work.read(GENERATED_PAGES[1])
        for expected in (
            "同学/同事: 丁同事",
            "室友: 辛",
            "城市地点: 戊市",
            "组织项目: 己项目",
            "公共人物: 癸教授",
            "同学: 尹寅",
        ):
            self.assertIn(expected, deep)
        self.assertNotIn("尹丑", deep)
        classmates = work.read(GENERATED_PAGES[2])
        self.assertIn("| 小丁 | 同学/同事 |", classmates)
        self.assertIn("| 辛 | 室友 |", classmates)
        index = work.read(GENERATED_PAGES[0])
        for row in ("| 戊市 |", "| 己项目 |", "| ab |", "| 李同学 |"):
            self.assertIn(row, index)
        self.assertNotIn("| 张同学 |", index)
        for page in GENERATED_PAGES:
            with self.subTest(page=page):
                data = work.frontmatter(page)
                self.assertEqual((data["Start"], data["end"]), ("2020-01-02", "2020-03-04"))


class BrokenRulesFiles(unittest.TestCase):
    def test_a_declared_file_that_cannot_be_used_stops_the_tool_before_it_writes(self):
        cases = (
            ("{", "不是合法的 JSON"),
            ('["丙市"]', "顶层"),
            ({"city_names": "丙市"}, "city_names"),
            ({"link_tag": {}}, "link_tag"),
            ({"diary_deep_audit": {"relation_rules": [["同学", "(?P<who>[一-龥])同学"]]}}, "relation_rules"),
        )
        for rules, fragment in cases:
            with self.subTest(rules=rules):
                work = ToolWorkspace(self)
                page = work.write("wiki/01 个人主线/甲.md", "# 甲\n\n正文。\n")
                original = page.read_text(encoding="utf-8")
                text = rules if isinstance(rules, str) else json.dumps(rules, ensure_ascii=False)
                work.write(RULES_FILE, text)
                work.set_rules()
                result = work.run("update_obsidian_tags.py")
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(RULES_FILE, result.stderr)
                self.assertIn(fragment, result.stderr)
                self.assertEqual(page.read_text(encoding="utf-8"), original)

    def test_a_declared_file_that_does_not_exist_is_an_error(self):
        work = ToolWorkspace(self)
        work.set_rules()
        result = work.run("update_obsidian_tags.py")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(RULES_FILE, result.stderr)


class RulesScope(unittest.TestCase):
    def test_rules_declared_for_the_whole_workspace_do_not_reach_a_knowledge_base(self):
        work = ToolWorkspace(self)
        work.set_rules({"city_names": ["丙市"]}, shared=True)
        work.write("wiki/01 个人主线/居住.md", "# 居住\n\n住在 [[丙市]]。\n")
        result = work.run("update_obsidian_tags.py")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(work.frontmatter("wiki/01 个人主线/居住.md")["location"], [])


class SharedToolsCarryNoTables(unittest.TestCase):
    def test_module_level_literals_stay_small(self):
        limit = 20
        for script in TOOLS:
            tree = ast.parse((PROJECT / "knowledge-engine/tools" / script).read_text(encoding="utf-8"))
            big = []
            for node in tree.body:
                value = node.value if isinstance(node, (ast.Assign, ast.AnnAssign)) else None
                if isinstance(node, ast.Expr) and isinstance(node.value, ast.Call) and node.value.args:
                    value = node.value.args[0]
                if isinstance(value, (ast.Dict, ast.Set, ast.List, ast.Tuple)):
                    size = len(value.keys) if isinstance(value, ast.Dict) else len(value.elts)
                    if size > limit:
                        big.append(f"第 {node.lineno} 行，{size} 项")
            self.assertEqual(big, [], f"{script} 的模块顶层又出现大型字面量表")


class ShippedExample(unittest.TestCase):
    def test_the_example_file_loads_and_every_tool_runs_with_it(self):
        work = ToolWorkspace(self)
        example = (PROJECT / "knowledge-engine/tools/rules.example.json").read_text(encoding="utf-8")
        work.write(RULES_FILE, example)
        work.set_rules()
        write_diaries(work)
        tagged = work.run("update_obsidian_tags.py")
        self.assertEqual(tagged.returncode, 0, tagged.stderr)
        for script in AUDIT_TOOLS:
            result = work.run(script, "--write")
            self.assertEqual(result.returncode, 0, result.stderr)
