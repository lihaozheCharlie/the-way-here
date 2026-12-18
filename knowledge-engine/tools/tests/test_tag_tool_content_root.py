"""内容根在工作区之外时，标签工具照常推导来源；只用临时目录里的虚构内容，不读写用户的知识文件。"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import yaml


PROJECT = Path(__file__).resolve().parents[3]
PAGE = "# 理解\n\n[[原始知识库/日记/甲|甲]]\n[[vault/demo/原始知识库/日记/乙|乙]]\n"
EXPECTED_SOURCES = ["原始知识库/日记/甲", "原始知识库/日记/乙"]


class TagToolWithExternalContentRoot(unittest.TestCase):
    def run_tool(self, declare_in_config: bool):
        temp = tempfile.TemporaryDirectory(prefix="twh-tag-content-root-")
        self.addCleanup(temp.cleanup)
        workspace = Path(temp.name) / "app"
        content = Path(temp.name) / "content"
        shutil.copytree(
            PROJECT / "knowledge-engine",
            workspace / "knowledge-engine",
            ignore=shutil.ignore_patterns("__pycache__", ".*"),
        )
        sources = content / "vault/demo/原始知识库"
        (sources / "日记").mkdir(parents=True)
        (sources / "日记" / "甲.md").write_text("# 甲\n\n虚构日记。\n")
        (sources / "日记" / "乙.md").write_text("# 乙\n\n虚构日记。\n")
        page = content / "vault/demo/wiki/01 个人主线/理解.md"
        page.parent.mkdir(parents=True)
        page.write_text(PAGE)
        knowledge_base: dict = {"paths": {"wiki": "vault/demo/wiki", "sources": "vault/demo/原始知识库"}}
        config: dict = {"version": 3, "defaultKnowledgeBase": "demo", "knowledgeBases": {"demo": knowledge_base}}
        env = {**os.environ, "THE_WAY_HERE_KNOWLEDGE_BASE": "demo"}
        env.pop("THE_WAY_HERE_CONTENT_ROOT", None)
        if declare_in_config:
            knowledge_base["storage"] = {"contentRoot": str(content)}
        else:
            env["THE_WAY_HERE_CONTENT_ROOT"] = str(content)
        (workspace / "the-way-here.config.yaml").write_text(yaml.safe_dump(config, allow_unicode=True))
        return subprocess.run(
            [sys.executable, str(workspace / "knowledge-engine/tools/update_obsidian_tags.py")],
            cwd=workspace,
            env=env,
            text=True,
            capture_output=True,
        ), page

    def check(self, declare_in_config: bool):
        result, page = self.run_tool(declare_in_config)
        self.assertEqual(result.returncode, 0, result.stderr)
        text = page.read_text(encoding="utf-8")
        self.assertTrue(text.startswith("---\n"), text)
        data = yaml.safe_load(text[4 : text.index("\n---\n", 4)])
        self.assertEqual(sorted(data["source"]), sorted(EXPECTED_SOURCES))
        self.assertTrue(text.endswith(PAGE))

    def test_derives_sources_when_the_environment_points_outside_the_workspace(self):
        self.check(declare_in_config=False)

    def test_derives_sources_when_the_config_declares_an_external_content_root(self):
        self.check(declare_in_config=True)


if __name__ == "__main__":
    unittest.main()
