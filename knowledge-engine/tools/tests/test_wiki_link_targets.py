"""链接校验和界面索引用同一套可解析规则：wiki 页面的一级标题算查找键，目录不算链接目标。"""
from __future__ import annotations

import re
import unittest

from support import ToolWorkspace


def counts(result) -> tuple[int, int]:
    match = re.search(r"missing=(\d+) ambiguous=(\d+)", result.stdout)
    assert match, result.stdout + result.stderr
    return int(match.group(1)), int(match.group(2))


class PageTitlesAreLinkTargets(unittest.TestCase):
    def test_a_wiki_page_heading_resolves_a_short_link(self):
        work = ToolWorkspace(self)
        work.write("wiki/01 个人主线/甲.md", '---\ntype: "wiki"\n---\n# 另一个标题\n\n正文。\n')
        work.write("wiki/01 个人主线/乙.md", "# 乙\n\n见 [[另一个标题]] 和 [[甲]]。\n")
        result = work.run("validate_wiki_links.py")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(counts(result), (0, 0))

    def test_the_heading_is_read_the_way_the_interface_reads_it(self):
        # frontmatter 里的 # 注释不是标题，二级标题不是标题，只认第一个一级标题，首尾空白去掉。
        work = ToolWorkspace(self)
        work.write(
            "wiki/01 个人主线/甲.md",
            '---\n# 这是 frontmatter 里的注释\ntype: "wiki"\n---\n\n## 二级标题\n\n# 真标题  \n\n# 第二个一级标题\n',
        )
        work.write(
            "wiki/01 个人主线/乙.md",
            "# 乙\n\n[[这是 frontmatter 里的注释]]、[[二级标题]]、[[第二个一级标题]]、[[真标题]]。\n",
        )
        result = work.run("validate_wiki_links.py")
        self.assertEqual(counts(result), (3, 0), result.stdout + result.stderr)
        self.assertNotIn("-> 真标题\n", result.stdout)
        for target in ("这是 frontmatter 里的注释", "二级标题", "第二个一级标题"):
            self.assertIn(f"-> {target}\n", result.stdout)

    def test_frontmatter_that_never_closes_leaves_no_title(self):
        # 界面索引把开头 --- 之后、没有闭合的整篇当作元数据；独占一行的 ... 也能结束它。
        work = ToolWorkspace(self)
        work.write("wiki/01 个人主线/未闭合.md", '---\ntype: "wiki"\n# 不算标题\n')
        work.write("wiki/01 个人主线/点号.md", '---\ntype: "wiki"\n...\n# 点号之后\n')
        work.write("wiki/01 个人主线/乙.md", "# 乙\n\n[[不算标题]]、[[点号之后]]。\n")
        result = work.run("validate_wiki_links.py")
        self.assertEqual(counts(result), (1, 0), result.stdout + result.stderr)
        self.assertIn("-> 不算标题\n", result.stdout)

    def test_titles_match_without_regard_to_case(self):
        work = ToolWorkspace(self)
        work.write("wiki/01 个人主线/甲.md", "# The Title\n\n正文。\n")
        work.write("wiki/01 个人主线/乙.md", "# 乙\n\n见 [[the title]]。\n")
        result = work.run("validate_wiki_links.py")
        self.assertEqual(counts(result), (0, 0), result.stdout + result.stderr)

    def test_two_pages_with_the_same_heading_make_the_link_ambiguous(self):
        work = ToolWorkspace(self)
        work.write("wiki/01 个人主线/甲.md", "# 同名\n\n正文。\n")
        work.write("wiki/02 人生阶段/乙.md", "# 同名\n\n正文。\n")
        work.write("wiki/03 关键事件与决策/丙.md", "# 丙\n\n见 [[同名]]。\n")
        result = work.run("validate_wiki_links.py")
        self.assertEqual(result.returncode, 1)
        self.assertEqual(counts(result), (0, 1), result.stdout + result.stderr)

    def test_a_source_heading_is_not_a_link_target(self):
        # 界面索引里来源页的标题是文件名，它的一级标题不是查找键。
        work = ToolWorkspace(self)
        work.write("sources/日记/2020-01-02 第一篇.md", "# 开篇\n\n正文。\n")
        work.write("wiki/01 个人主线/甲.md", "# 甲\n\n见 [[开篇]] 和 [[2020-01-02 第一篇]]。\n")
        result = work.run("validate_wiki_links.py")
        self.assertEqual(counts(result), (1, 0), result.stdout + result.stderr)
        self.assertIn("-> 开篇\n", result.stdout)

    def test_a_directory_is_not_a_link_target(self):
        work = ToolWorkspace(self)
        work.write("wiki/01 个人主线/甲.md", "# 甲\n\n见 [[wiki/01 个人主线|主线]]。\n")
        result = work.run("validate_wiki_links.py")
        self.assertEqual(result.returncode, 1)
        self.assertEqual(counts(result), (1, 0), result.stdout + result.stderr)
        self.assertIn("-> wiki/01 个人主线\n", result.stdout)
