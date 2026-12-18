"""测试用的临时工作区：拷一份 knowledge-engine，建一个只含虚构内容的知识库，工具只在这里运行。"""
from __future__ import annotations

import datetime as dt
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any

import yaml


PROJECT = Path(__file__).resolve().parents[3]
KNOWLEDGE_BASE = "demo"
RULES_FILE = "knowledge-engine.rules.json"


class ToolWorkspace:
    """临时工作区。知识库放在 app/demo 下；环境变量只带这一个知识库，不继承外层内容根。"""

    def __init__(self, test: unittest.TestCase) -> None:
        temp = tempfile.TemporaryDirectory(prefix="twh-tools-")
        test.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "workspace"
        shutil.copytree(
            PROJECT / "knowledge-engine",
            self.root / "knowledge-engine",
            ignore=shutil.ignore_patterns("__pycache__", ".*"),
        )
        shutil.copy(PROJECT / "AGENTS.md", self.root / "AGENTS.md")
        self.kb = self.root / "app" / KNOWLEDGE_BASE
        self.wiki = self.kb / "wiki"
        self.sources = self.kb / "sources"
        self.wiki.mkdir(parents=True)
        self.sources.mkdir()
        self.save_config(
            {
                "version": 3,
                "defaultKnowledgeBase": KNOWLEDGE_BASE,
                "knowledgeBases": {
                    KNOWLEDGE_BASE: {
                        "paths": {
                            "wiki": f"app/{KNOWLEDGE_BASE}/wiki",
                            "sources": f"app/{KNOWLEDGE_BASE}/sources",
                        }
                    }
                },
            }
        )
        self.env = {key: value for key, value in os.environ.items() if not key.startswith("THE_WAY_HERE_")}
        self.env["THE_WAY_HERE_KNOWLEDGE_BASE"] = KNOWLEDGE_BASE
        self.env["PYTHONPATH"] = str(self.root / "knowledge-engine/tools")

    def save_config(self, config: dict[str, Any]) -> None:
        text = yaml.safe_dump(config, allow_unicode=True)
        (self.root / "the-way-here.config.yaml").write_text(text, encoding="utf-8")

    def config(self) -> dict[str, Any]:
        text = (self.root / "the-way-here.config.yaml").read_text(encoding="utf-8")
        return yaml.safe_load(text)

    def set_rules(self, rules: dict[str, Any] | None = None, *, shared: bool = False) -> Path:
        """写规则文件并在配置里声明，返回文件路径；rules 为空时只声明、不写文件。

        shared=True 把声明写在根配置的 paths 下，而不是知识库自己的 paths 下。
        """
        if rules is not None:
            self.write(RULES_FILE, json.dumps(rules, ensure_ascii=False, indent=2))
        config = self.config()
        holder = config if shared else config["knowledgeBases"][KNOWLEDGE_BASE]
        holder.setdefault("paths", {})["rules"] = f"app/{KNOWLEDGE_BASE}/{RULES_FILE}"
        self.save_config(config)
        return self.kb / RULES_FILE

    def write(self, relative: str, text: str) -> Path:
        """在知识库根下写一个文件，返回它的路径。"""
        path = self.kb / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
        return path

    def read(self, relative: str) -> str:
        return (self.kb / relative).read_text(encoding="utf-8")

    def frontmatter(self, relative: str) -> dict[str, Any]:
        """读成一串字符串：YAML 会把 2020-01-02 这样的日期解析成 date，这里统一转回文本。"""
        text = self.read(relative)
        data = yaml.safe_load(text.split("\n---", 1)[0][4:])
        return {key: value.isoformat() if isinstance(value, dt.date) else value for key, value in data.items()}

    def run(self, script: str, *args: str) -> subprocess.CompletedProcess:
        command = [sys.executable, str(self.root / "knowledge-engine/tools" / script), *args]
        return subprocess.run(command, cwd=self.root, env=self.env, text=True, capture_output=True, check=False)

    def python(self, program: str) -> subprocess.CompletedProcess:
        """在临时工作区里执行一段 Python，用来直接调用工具模块的函数。"""
        command = [sys.executable, "-c", program]
        return subprocess.run(command, cwd=self.root, env=self.env, text=True, capture_output=True, check=False)
