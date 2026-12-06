"""Skill 体系验证器的库级检查只看知识库里有没有对应的东西，和 validation.commands 是否为空无关。"""
from __future__ import annotations

import unittest

from support import ToolWorkspace


STRUCTURE = "wiki/99 维护规则/Wiki 结构与约定.md"


class KnowledgeBaseChecks(unittest.TestCase):
    def library_without_server_validation(self) -> ToolWorkspace:
        # commands 为空只表示这个库不跑服务端校验命令。
        work = ToolWorkspace(self)
        config = work.config()
        config["knowledgeBases"]["demo"]["validation"] = {"commands": []}
        work.save_config(config)
        return work

    def test_references_into_the_library_are_checked_once_it_declares_its_structure(self):
        work = self.library_without_server_validation()
        work.write(STRUCTURE, "# Wiki 结构与约定\n\n目录约定见 `wiki/99 维护规则/尚未写出的页面.md`。\n")
        result = work.run("validate_skill_system.py")
        self.assertIn("missing reference 'wiki/99 维护规则/尚未写出的页面.md'", result.stdout)
        self.assertIn("validation_scope=full", result.stdout)
        self.assertEqual(result.returncode, 1)

    def test_stale_generated_indexes_are_reported(self):
        work = self.library_without_server_validation()
        work.write("sources/日记/2020-01-02 第一篇.md", "# 第一篇\n\n正文。\n")
        work.write("wiki/08 来源索引/日记实体抽取索引.md", "# 日记实体抽取索引\n\n这份内容不是工具生成的。\n")
        result = work.run("validate_skill_system.py")
        self.assertIn("generated outputs are stale", result.stdout)
        self.assertEqual(result.returncode, 1)

    def test_a_library_without_the_structure_document_stays_a_static_check(self):
        work = self.library_without_server_validation()
        result = work.run("validate_skill_system.py")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("validation_scope=static errors=0", result.stdout)
