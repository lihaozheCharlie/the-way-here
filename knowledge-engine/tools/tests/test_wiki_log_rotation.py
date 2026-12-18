"""构建日志轮换和归档页的标签处理；只用临时工作区里的虚构内容，不读写用户的知识文件。"""
from __future__ import annotations

import datetime as dt
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import yaml


PROJECT = Path(__file__).resolve().parents[3]
FRONTMATTER = "---\ntype: \"log\"\naliases: []\ntags:\n  - \"来源/wiki\"\nstatus: \"active\"\n---\n\n"
LIMIT = 260
TODAY = dt.date.today().isoformat()
ENTRY_HEADING = re.compile(r"^## (?:\[(\d{4}-\d{2}-\d{2})\]|(\d{4}-\d{2}-\d{2}))", re.MULTILINE)
FOLDER = "wiki/99 维护规则/构建日志"
ENTRIES = [
    "## [2026-10-01] 摄取第一篇\n\n"
    "- 实际变化：更新了 [[wiki/01 个人主线/甲|甲]]。\n"
    "- 相对链接见 [说明](../AGENTS.md)，外部链接见 [例子](https://example.com/a)。\n\n",
    "## 2026-10-18 摄取第二篇\n\n- 影响矩阵：personal-line=update.\n\n",
    "## [2026-11-24] 重写回信\n\n- 未做：没有批量重写其余旧回信。\n\n",
    "## [2026-12-02] 摄取第三篇\n\n- 实际变化：补充了转岗落地。\n\n",
]


class WikiLogRotation(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="twh-log-rotation-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / "workspace"
        self.root.mkdir()
        ignore = shutil.ignore_patterns("__pycache__", ".*")
        shutil.copytree(PROJECT / "knowledge-engine", self.root / "knowledge-engine", ignore=ignore)
        self.kb = os.environ.get("THE_WAY_HERE_KNOWLEDGE_BASE", "demo")
        self.base = self.root / "app" / self.kb
        self.wiki = self.base / "wiki"
        (self.wiki / "01 个人主线").mkdir(parents=True)
        sources = self.base / "sources"
        sources.mkdir()
        (self.base / "AGENTS.md").write_text("# 说明\n")
        (self.wiki / "01 个人主线" / "甲.md").write_text("# 甲\n\n演示页面。\n")
        config = {
            "version": 3,
            "defaultKnowledgeBase": self.kb,
            "knowledgeBases": {
                self.kb: {
                    "paths": {
                        "wiki": str(self.wiki.relative_to(self.root)),
                        "sources": str(sources.relative_to(self.root)),
                    }
                }
            },
        }
        (self.root / "the-way-here.config.yaml").write_text(yaml.safe_dump(config, allow_unicode=True))
        # 不继承外层的内容根：桌面版启动过的 shell 会导出它，测试只在自己的临时工作区里运行。
        self.env = {
            **{key: value for key, value in os.environ.items() if key != "THE_WAY_HERE_CONTENT_ROOT"},
            "THE_WAY_HERE_KNOWLEDGE_BASE": self.kb,
            "PYTHONPATH": str(self.root / "knowledge-engine/tools"),
        }
        self.log = self.wiki / "log.md"
        self.archives = self.base / FOLDER
        self.log.write_text(FRONTMATTER + "# Wiki Log\n\n> 追加式日志。\n\n" + "".join(ENTRIES))

    def run_tool(self, name, *args):
        script = str(self.root / "knowledge-engine/tools" / name)
        return subprocess.run(
            [sys.executable, script, *args], cwd=self.root, env=self.env, text=True, capture_output=True
        )

    def summary(self, result):
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        return dict(pair.split("=") for pair in result.stdout.strip().split("\n")[-1].split(" "))

    def rotate(self, limit=LIMIT, *flags):
        return self.run_tool("rotate_wiki_log.py", *flags, "--max-bytes", str(limit))

    def archive_files(self):
        return sorted(self.archives.glob("log-*.md"))

    def snapshot(self):
        return sorted((path.name, path.read_text()) for path in self.archives.iterdir()), self.log.read_text()

    def test_check_reports_oversize_without_touching_files(self):
        before = self.log.read_text()
        result = self.rotate(LIMIT, "--check")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("rotated=0", result.stdout)
        self.assertIn(f"bytes={len(before.encode('utf-8'))} max_bytes={LIMIT}", result.stdout)
        self.assertIn("超过阈值", result.stderr)
        self.assertEqual(self.log.read_text(), before)
        self.assertFalse(self.archives.exists())
        self.assertEqual(self.summary(self.rotate(10000, "--check"))["rotated"], "0")

    def test_rotates_entries_in_order_and_resets_the_current_log(self):
        summary = self.summary(self.rotate())
        self.assertEqual((summary["rotated"], summary["entries"]), ("1", "4"))
        files = self.archive_files()
        self.assertEqual(len(files), int(summary["archives"]))
        self.assertGreaterEqual(len(files), 2)
        expected_names = [f"log-{TODAY}-{index}.md" for index in range(1, len(files) + 1)]
        self.assertEqual([path.name for path in files], expected_names)
        bodies = [text[text.index("\n## ") + 1:] for text in (path.read_text() for path in files)]
        expected = "".join(ENTRIES).replace("](../AGENTS.md)", "](../../../AGENTS.md)")
        self.assertEqual("\n".join(bodies), expected)
        self.assertNotIn("](../AGENTS.md)", files[0].read_text())
        self.assertIn("](https://example.com/a)", files[0].read_text())
        self.assertIn('type: "log"', files[0].read_text())
        self.assertIn("[[wiki/log|log]]", files[0].read_text())
        largest = max(len(entry.encode("utf-8")) for entry in ENTRIES)
        self.assertTrue(all(len(body.encode("utf-8")) <= LIMIT + largest for body in bodies))
        current = self.log.read_text()
        self.assertNotIn("摄取第一篇", current)
        self.assertIn('type: "log"', current)
        self.assertIn("\n# Wiki Log\n> 追加式日志。\n", current)
        for path in files:
            self.assertIn(f"[[{FOLDER}/{path.stem}|{path.stem}]]", current)
        self.assertEqual(sum(int(count) for count in re.findall(r"（(\d+) 条", current)), 4)
        self.assertIn("2026-10-01 至 2026-11-24", current)
        self.assertIn("自动归档到下面的归档页", current)
        self.assertNotIn(f"[[{FOLDER}|", current)
        self.assertNotIn(".md|", current)
        self.assertTrue(current.endswith("）\n\n"), current[-40:])

    def test_rotated_log_is_left_alone_once_under_the_limit(self):
        self.rotate()
        before = self.snapshot()
        self.assertEqual(self.summary(self.rotate(10000))["rotated"], "0")
        self.assertEqual(self.rotate(10000, "--check").returncode, 0)
        self.assertEqual(self.snapshot(), before)

    def test_oversize_log_without_entries_is_reported_and_left_alone(self):
        self.log.write_text(FRONTMATTER + "# Wiki Log\n\n只有一段没有条目标题的长文字。\n")
        before = self.log.read_text()
        result = self.rotate(60)
        self.assertEqual(result.returncode, 2)
        self.assertIn("没有可归档的条目", result.stderr)
        self.assertEqual(self.log.read_text(), before)
        self.assertFalse(self.archives.exists())
        self.assertEqual(self.rotate(60, "--check").returncode, 1)

    def test_archive_pages_are_tagged_as_logs(self):
        self.rotate()
        first = self.run_tool("update_obsidian_tags.py")
        self.assertEqual(first.returncode, 0, first.stderr)
        archive = self.archive_files()[0].read_text()
        dates = [match.group(1) or match.group(2) for match in ENTRY_HEADING.finditer(archive)]
        self.assertIn('type: "log"', archive)
        self.assertIn('"类型/日志"', archive)
        self.assertNotIn('"类型/维护"', archive)
        self.assertIn('status: "active"', archive)
        self.assertIn(f"Start: {min(dates)}", archive)
        self.assertIn(f"end: {max(dates)}", archive)
        self.assertNotIn("updated=0", first.stdout)
        self.assertIn("updated=0", self.run_tool("update_obsidian_tags.py").stdout)
        links = self.run_tool("validate_wiki_links.py")
        self.assertEqual(links.returncode, 0, links.stdout + links.stderr)
        self.assertIn("missing=0 ambiguous=0", links.stdout)

    def test_same_day_archives_get_a_distinct_name(self):
        self.archives.mkdir(parents=True)
        existing = self.archives / f"log-{TODAY}-1.md"
        existing.write_text("已经存在的归档\n")
        summary = self.summary(self.rotate())
        self.assertEqual(existing.read_text(), "已经存在的归档\n")
        self.assertEqual(len(self.archive_files()), 1 + int(summary["archives"]))
        current = self.log.read_text()
        self.assertTrue(all(f"{path.stem}|{path.stem}]]" in current for path in self.archive_files()))


if __name__ == "__main__":
    unittest.main()
