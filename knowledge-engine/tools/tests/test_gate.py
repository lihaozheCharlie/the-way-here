"""质量门会跑 knowledge-engine/tools/tests 下的测试：有测试失败时，门跟着失败。"""
from __future__ import annotations

import subprocess
import sys
import unittest

from support import ToolWorkspace


TESTS_COMMAND = "python3 -m unittest discover -s knowledge-engine/tools/tests"
TESTS_STEP = "unittest"
PASSING_TEST = (
    "import unittest\n\n\nclass Passing(unittest.TestCase):\n"
    "    def test_passes(self):\n        self.assertTrue(True)\n"
)
FAILING_TEST = (
    "import unittest\n\n\nclass Failing(unittest.TestCase):\n"
    '    def test_fails(self):\n        self.fail("故意失败")\n'
)


class GateRunsToolTests(unittest.TestCase):
    def setUp(self):
        self.work = ToolWorkspace(self)
        # 临时工作区里只留一个最小的测试文件，免得门在自己的测试步骤里把整套测试再跑一遍。
        self.tests = self.work.root / "knowledge-engine/tools/tests"
        for path in self.tests.glob("test_*.py"):
            path.unlink()
        self.sample = self.tests / "test_sample.py"
        self.sample.write_text(PASSING_TEST, encoding="utf-8")

    def gate(self, *args: str) -> subprocess.CompletedProcess:
        script = str(self.work.root / "knowledge-engine/tools/gate.py")
        options = {"cwd": self.work.root, "env": self.work.env, "text": True, "capture_output": True, "check": False}
        return subprocess.run([sys.executable, script, *args], **options)

    def test_the_dry_run_lists_the_tool_tests(self):
        result = self.gate("--dry-run", "--kb", "demo")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(TESTS_COMMAND, result.stdout)

    def test_passing_tool_tests_show_up_as_a_passing_step(self):
        result = self.gate("--kb", "demo")
        self.assertIn(f"PASS: {TESTS_STEP}", result.stdout)
        self.assertIn("Ran 1 test", result.stdout)

    def test_a_failing_tool_test_fails_the_gate(self):
        self.sample.write_text(FAILING_TEST, encoding="utf-8")
        result = self.gate("--kb", "demo")
        self.assertEqual(result.returncode, 1)
        self.assertIn(f"FAIL: {TESTS_STEP}", result.stdout)
        self.assertIn("故意失败", result.stdout)
