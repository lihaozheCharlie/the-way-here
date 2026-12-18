"""实体审计生成索引时的原子写入：临时文件不带点前缀，Pi 的系统沙箱才允许创建；只用临时工作区。"""

from __future__ import annotations

import importlib.util
import unittest
from pathlib import Path


SUPPORT = Path(__file__).resolve().with_name("support.py")
SPEC = importlib.util.spec_from_file_location("tools_test_support", SUPPORT)
SUPPORT_MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SUPPORT_MODULE)
ToolWorkspace = SUPPORT_MODULE.ToolWorkspace

INDEX = "---\ntype: index\n---\n\n| 实体 | 篇数 |\n| --- | --- |\n"
PROGRAM = """
import pathlib, sys, tempfile
module = __import__({module!r})
target = pathlib.Path({target_str!r})
seen = []
original = tempfile.mkstemp


def recording(*args, **kwargs):
    seen.append(kwargs.get("prefix", tempfile.gettempprefix()))
    return original(*args, **kwargs)


tempfile.mkstemp = recording
try:
    changed = module.apply_generated_output(target, {index!r}, write=True)
finally:
    tempfile.mkstemp = original
siblings = sorted(p.name for p in target.parent.iterdir())
print("changed", changed, "prefixes", seen, "siblings", siblings)
"""


class GeneratedOutput(unittest.TestCase):
    def test_temporary_file_has_no_dot_prefix(self):
        for script in ("diary_entity_audit", "diary_entity_deep_audit"):
            with self.subTest(script=script):
                work = ToolWorkspace(self)
                target = work.kb / "wiki/08 来源索引/索引.md"
                target.parent.mkdir(parents=True, exist_ok=True)
                result = work.python(PROGRAM.format(module=script, target_str=str(target.resolve()), index=INDEX))
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(
                    result.stdout.strip().splitlines()[-1], "changed True prefixes ['索引.md.'] siblings ['索引.md']"
                )
                self.assertEqual(target.read_text(encoding="utf-8"), INDEX)


if __name__ == "__main__":
    unittest.main()
