"""质量门会跑 knowledge-engine/tools/tests 下的测试：有测试失败时，门跟着失败。"""
from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

from support import ToolWorkspace


TESTS_COMMAND = "python3 -m unittest discover -s knowledge-engine/tools/tests"
TESTS_STEP = "unittest"
RUFF_COMMAND = "ruff check --no-cache knowledge-engine"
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

    def gate(self, *args: str, env: dict[str, str] | None = None) -> subprocess.CompletedProcess:
        script = str(self.work.root / "knowledge-engine/tools/gate.py")
        options: dict[str, Any] = {
            "cwd": self.work.root,
            "env": env or self.work.env,
            "text": True,
            "capture_output": True,
            "check": False,
        }
        return subprocess.run([sys.executable, script, *args], **options)

    def test_the_dry_run_lists_the_tool_tests(self):
        result = self.gate("--dry-run", "--kb", "demo")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(TESTS_COMMAND, result.stdout)
        self.assertIn(RUFF_COMMAND, result.stdout)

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

    def test_the_bundled_engine_skips_ruff_instead_of_passing_or_failing(self):
        result = self.gate("--kb", "demo", env={**self.work.env, "TWH_BUNDLED_ENGINE": "/anonymous/engine"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("SKIP: ruff（", result.stdout)
        self.assertNotIn("PASS: ruff", result.stdout)
        self.assertIn("跳过=1 失败=0", result.stdout)
        summaries = list((self.work.root / "studio/.runtime/gate").glob("wiki-*.json"))
        records = json.loads(summaries[0].read_text(encoding="utf-8"))
        ruff = [record for record in records["steps"] if record["name"] == "ruff"]
        self.assertEqual([record["status"] for record in ruff], ["skip"])


def launcher(argv: list[str]) -> str:
    """去掉参数后的启动方式：ruff、python -m ruff 或 uvx ruff。"""
    if argv[0] == sys.executable:
        return " ".join(argv[:3])
    return " ".join(argv[:2]) if argv[0] == "uvx" else argv[0]


class GateStartsRuff(unittest.TestCase):
    """ruff 先用 PATH 上的可执行文件，再是解释器里的模块，最后才是 uvx。"""

    def setUp(self):
        path = Path(__file__).resolve().parents[1] / "gate.py"
        spec = importlib.util.spec_from_file_location("gate_under_test", path)
        assert spec is not None and spec.loader is not None
        self.gate = importlib.util.module_from_spec(spec)
        # dataclass 解析标注时要回 sys.modules 找这个模块。
        sys.modules[spec.name] = self.gate
        spec.loader.exec_module(self.gate)
        self.workspace = Path("/unused")

    def install(self, available: set[str], working: set[str]) -> list[list[str]]:
        """available 是 PATH 上找得到的命令，working 是 --version 跑得通的启动方式。返回启动过的每条命令。"""
        ran: list[list[str]] = []

        def which(name: str, path: str | None = None) -> str | None:
            return f"/bin/{name}" if name in available else None

        def execute(argv: list[str], workspace: Path, env: dict[str, str]) -> Any:
            ran.append(list(argv))
            name = launcher(argv)
            ok = name in working
            return self.gate.Run(argv, 0 if ok else 2, f"ruff 1.0 {name}\n" if ok else "", "")

        for patcher in [
            mock.patch.object(self.gate.shutil, "which", which),
            mock.patch.object(self.gate, "execute", execute),
        ]:
            patcher.start()
            self.addCleanup(patcher.stop)
        return ran

    def test_the_executable_on_path_comes_first_and_runs_without_a_cache(self) -> None:
        ran = self.install({"ruff", "uvx"}, {"ruff", f"{sys.executable} -m ruff", "uvx ruff"})
        step = self.gate.step_ruff(self.workspace, {})
        self.assertTrue(step.passed, step.detail)
        self.assertEqual(step.detail, "ruff 1.0 ruff")
        self.assertEqual(ran[-1], ["ruff", "check", "--no-cache", "knowledge-engine"])

    def test_the_interpreter_module_is_used_before_uvx(self) -> None:
        self.install({"uvx"}, {f"{sys.executable} -m ruff", "uvx ruff"})
        module = [sys.executable, "-m", "ruff"]
        found = self.gate.find_ruff(self.workspace, {})
        self.assertEqual(found, (module, f"ruff 1.0 {' '.join(module)}"))

    def test_nothing_usable_is_a_failure_that_says_how_to_install(self) -> None:
        self.install({"uvx"}, set())
        step = self.gate.step_ruff(self.workspace, {})
        self.assertFalse(step.passed)
        self.assertIn("requirements.txt", step.detail)
