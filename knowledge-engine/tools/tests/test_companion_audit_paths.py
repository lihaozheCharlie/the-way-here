"""回信模板审计脚本怎样解析命令行路径；只用临时工作区里的虚构内容，不读写用户的知识文件。"""
from __future__ import annotations

import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from support import KNOWLEDGE_BASE, ToolWorkspace


SCRIPT = "knowledge-engine/skills/build/companion-reflection/scripts/audit_style_repetition.py"
LETTER_DIR = "wiki/12 近况对话"
LETTER = "2026-12-19 测试回信.md"
LETTER_TEXT = "# 2026-12-19 写给测试的你\n\n这一段只为测试路径而写，不对应任何真实材料。\n"


class CompanionAuditPaths(unittest.TestCase):
    def setUp(self):
        self.work = ToolWorkspace(self)
        # Agent 的 bash 里没有 PYTHONPATH，脚本要自己找到 vault_context。
        self.env = {key: value for key, value in self.work.env.items() if key != "PYTHONPATH"}

    def audit(self, *paths: str, content_root: Path | None = None) -> subprocess.CompletedProcess:
        env = {**self.env, "THE_WAY_HERE_CONTENT_ROOT": str(content_root)} if content_root else self.env
        return subprocess.run(
            [sys.executable, str(self.work.root / SCRIPT), *paths],
            cwd=self.work.root,
            env=env,
            text=True,
            capture_output=True,
            check=False,
        )

    def write_letter(self, knowledge_base_root: Path) -> None:
        path = knowledge_base_root / LETTER_DIR / LETTER
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(LETTER_TEXT, encoding="utf-8")

    def test_a_path_relative_to_the_knowledge_base_root_is_found(self):
        self.write_letter(self.work.kb)
        result = self.audit(f"{LETTER_DIR}/{LETTER}")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(result.stdout.startswith("files=1 generic_heading_pages="), result.stdout)

    def test_a_path_relative_to_the_content_root_is_found(self):
        # 内容根在工作区之外，知识库在它下面；给相对内容根的路径也要找得到。
        with tempfile.TemporaryDirectory(prefix="twh-companion-content-") as name:
            content = Path(name)
            self.write_letter(content / "app" / KNOWLEDGE_BASE)
            result = self.audit(f"app/{KNOWLEDGE_BASE}/{LETTER_DIR}/{LETTER}", content_root=content)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertTrue(result.stdout.startswith("files=1 generic_heading_pages="), result.stdout)

    def test_a_path_that_exists_nowhere_is_an_error(self):
        missing = f"{LETTER_DIR}/没有这封回信.md"
        result = self.audit(missing)
        self.assertEqual(result.returncode, 2)
        self.assertEqual(result.stdout, "")
        self.assertEqual(len(result.stderr.strip().splitlines()), 1, result.stderr)
        self.assertIn(missing, result.stderr)

    def test_an_existing_path_with_no_letters_still_reports_files_zero(self):
        (self.work.kb / LETTER_DIR).mkdir(parents=True)
        result = self.audit(LETTER_DIR)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), "files=0")


if __name__ == "__main__":
    unittest.main()
