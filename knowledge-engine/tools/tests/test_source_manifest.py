"""来源快照的比对：只有原始笔记正文变了才算违规；只用临时工作区里的虚构内容。"""

from __future__ import annotations

import importlib.util
import json
import unittest
from pathlib import Path


SUPPORT = Path(__file__).resolve().with_name("support.py")
SPEC = importlib.util.spec_from_file_location("tools_test_support", SUPPORT)
SUPPORT_MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SUPPORT_MODULE)
ToolWorkspace = SUPPORT_MODULE.ToolWorkspace

PAGE = "# 甲\n\n可追溯的判断。\n\n## 关联\n\n- [[日记/一天]]\n"
NOTE = '---\ntags:\n  - "日记"\n---\n\n这周开始在新团队上手。\n\n被退回了一次提交。\n'


class SourceManifest(unittest.TestCase):
    def setUp(self):
        work = ToolWorkspace(self)
        self.note = work.write("sources/日记/一天.md", NOTE)
        work.write("wiki/01 个人主线/甲.md", PAGE)
        self.work = work

    def check(self):
        return self.work.run("source_manifest.py", "--check", "audit/before.json")

    def test_pipeline_sections_and_frontmatter_are_not_a_violation(self):
        self.assertEqual(self.work.run("source_manifest.py", "--snapshot", "audit/before.json").returncode, 0)
        self.note.write_text(NOTE + "\n## 状态追踪\n\n- 新部门\n", encoding="utf-8")
        result = self.check()
        self.assertEqual((result.returncode, result.stderr), (0, ""))
        self.assertIn("sources: changed=0 removed=0 added=0 metadata_only=0 pipeline_only=1", result.stdout)
        self.assertIn("APPEND  sources/日记/一天.md", result.stdout)
        self.note.write_text(NOTE.replace('  - "日记"\n', '  - "日记"\n  - "阶段/过渡"\n', 1), encoding="utf-8")
        result = self.check()
        self.assertEqual(result.returncode, 0)
        self.assertIn("metadata_only=1 pipeline_only=0", result.stdout)

    def test_rewritten_or_removed_narrative_fails(self):
        self.work.run("source_manifest.py", "--snapshot", "audit/before.json")
        self.note.write_text(NOTE.replace("被退回了一次提交。", "一切顺利。"), encoding="utf-8")
        result = self.check()
        self.assertEqual(result.returncode, 1)
        self.assertIn("sources: changed=1", result.stdout)
        self.assertIn("原始笔记正文不应被改写", result.stderr)
        self.note.unlink()
        self.assertEqual(self.check().returncode, 1)

    def test_wiki_keeps_a_heading_named_关联_as_content(self):
        self.work.run("source_manifest.py", "--snapshot", "audit/before.json")
        page = self.work.kb / "wiki/01 个人主线/甲.md"
        page.write_text(PAGE + "- [[日记/两天]]\n", encoding="utf-8")
        result = self.check()
        self.assertEqual(result.returncode, 0)
        self.assertIn("wiki: changed=1", result.stdout)

    def test_reads_a_snapshot_taken_before_narrative_hashes_existed(self):
        target = self.work.root / "audit/before.json"
        self.work.run("source_manifest.py", "--snapshot", str(target))
        data = json.loads(target.read_text(encoding="utf-8"))
        for entry in data["roots"]["sources"]["files"].values():
            entry.pop("narrative_sha256")
        target.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        self.note.write_text(NOTE + "\n## 关联\n\n- [[wiki/01 个人主线/甲]]\n", encoding="utf-8")
        # 没有正文哈希的旧快照只能按去掉 frontmatter 的正文比对，追加区块会被当成变化。
        self.assertEqual(self.check().returncode, 1)


if __name__ == "__main__":
    unittest.main()
