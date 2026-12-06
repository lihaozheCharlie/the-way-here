"""update_obsidian_tags.py 读 frontmatter：行内数组 `[a, b]` 是列表，不是一串字符。"""
from __future__ import annotations

import unittest

from support import ToolWorkspace


class InlineArrayProperties(unittest.TestCase):
    def test_inline_arrays_keep_their_values(self):
        work = ToolWorkspace(self)
        work.write(
            "wiki/01 个人主线/甲.md",
            "---\n"
            'type: "wiki"\n'
            "aliases: [甲一, 甲二]\n"
            'tags: [custom, "另一个"]\n'
            'status: "active"\n'
            "---\n# 甲\n\n正文。\n",
        )
        first = work.run("update_obsidian_tags.py")
        second = work.run("update_obsidian_tags.py")
        self.assertEqual((first.returncode, second.returncode), (0, 0), first.stderr + second.stderr)
        self.assertIn("updated=0", second.stdout)
        data = work.frontmatter("wiki/01 个人主线/甲.md")
        self.assertEqual(data["aliases"], ["甲一", "甲二"])
        self.assertEqual(
            sorted(data["tags"]),
            sorted(["custom", "另一个", "wiki/个人主线", "主线/甲", "来源/wiki", "类型/wiki"]),
        )

    def test_every_list_property_reads_an_inline_array(self):
        work = ToolWorkspace(self)
        program = (
            "import update_obsidian_tags as t\n"
            "data, kept = t.parse_frontmatter([\n"
            '    \'type: "wiki"\',\n'
            '    "aliases: [甲一, 甲二]",\n'
            '    "tags: []",\n'
            '    "location: [丙市]",\n'
            '    "source: [sources/甲.md, sources/乙.md]",\n'
            '    "custom: [1, 2]",\n'
            '    "只保留: 原样",\n'
            "])\n"
            'assert data == {"type": "wiki", "aliases": ["甲一", "甲二"], "tags": [], "location": ["丙市"], '
            '"source": ["sources/甲.md", "sources/乙.md"]}, data\n'
            'assert kept == ["custom: [1, 2]", "只保留: 原样"], kept\n'
            'assert t.parse_frontmatter(["aliases: 甲一", "location:"])[0] == {"aliases": ["甲一"], "location": []}\n'
            'block = t.parse_frontmatter(["aliases:", \'  - "甲一"\', \'  - "甲二"\'])[0]\n'
            'assert block == {"aliases": ["甲一", "甲二"]}, block\n'
            "print(True)\n"
        )
        result = work.python(program)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("True", result.stdout)
