#!/usr/bin/env python3
"""构建日志轮换：wiki/log.md 超过阈值时，把已有条目按原顺序归档，再从空日志继续追加。

条目以二级标题 `## [YYYY-MM-DD] …` 或 `## YYYY-MM-DD …` 开头，归档时永不拆开。归档文件放在
`wiki/99 维护规则/构建日志/`，按轮换日期命名，一次拆成多份时加序号。条目正文原样搬走，不改写；
唯一的调整是条目里的相对链接按新位置补足目录深度，移动后仍指向原文件。

用法（从仓库根运行）：
    THE_WAY_HERE_KNOWLEDGE_BASE=<id> python3 knowledge-engine/tools/rotate_wiki_log.py
        超限就轮换；加 --check 时只检查，超限退出码 1；超限却没有条目可归档时退出码 2。
输出一行：bytes=<轮换前字节数> max_bytes=<阈值> rotated=<0|1> archives=<新建归档数> entries=<归档条目数>
"""

from __future__ import annotations

import argparse
import datetime as dt
import os
import re
import sys
from pathlib import Path

from vault_context import KNOWLEDGE_BASE_ROOT, WIKI_LOG, WIKI_LOG_ARCHIVE_DIR


DEFAULT_MAX_BYTES = 100_000
ENTRY_HEADING_RE = re.compile(r"^## (?:\[(\d{4}-\d{2}-\d{2})\]|(\d{4}-\d{2}-\d{2}))")
MD_LINK_RE = re.compile(r"(\[[^\]]*\]\()([^\s)]+)(\))")
FRONTMATTER = (
    "---\n",
    'type: "log"\n',
    "aliases: []\n",
    "tags:\n",
    '  - "来源/wiki"\n',
    '  - "类型/wiki"\n',
    '  - "类型/日志"\n',
    'status: "active"\n',
    "---\n",
)


def split_frontmatter(text: str) -> tuple[str, str]:
    """返回 (前置元数据原文, 正文)。"""
    if not text.startswith("---\n"):
        return "", text
    end = text.find("\n---\n", 4)
    if end == -1:
        return "", text
    return text[: end + 5], text[end + 5 :]


def split_entries(body: str) -> tuple[list[str], list[list[str]]]:
    """把正文切成 (第一条之前的行, 各条目的行)，行内容原样保留。"""
    lines = body.split("\n")
    starts = [index for index, line in enumerate(lines) if ENTRY_HEADING_RE.match(line)]
    if not starts:
        return lines, []
    bounds = [*starts, len(lines)]
    entries = [lines[bounds[number] : bounds[number + 1]] for number in range(len(starts))]
    return lines[: starts[0]], entries


def rebase_links(text: str, old_dir: Path, new_dir: Path) -> str:
    """相对链接按新位置补足目录深度，指向的文件不变。"""

    def replace(match: re.Match[str]) -> str:
        target = match.group(2)
        if re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*:", target) or target.startswith(("/", "#")):
            return match.group(0)
        file_name, _, fragment = target.partition("#")
        original = (old_dir / file_name).resolve()
        rebased = Path(os.path.relpath(original, new_dir.resolve())).as_posix()
        tail = f"#{fragment}" if fragment else ""
        return f"{match.group(1)}{rebased}{tail}{match.group(3)}"

    return MD_LINK_RE.sub(replace, text)


def pack(entries: list[list[str]], limit: int) -> list[list[list[str]]]:
    """按原顺序装箱：装进一条后超过阈值就封箱，每份最多比阈值多一条。"""
    parts: list[list[list[str]]] = []
    current: list[list[str]] = []
    size = 0
    for entry in entries:
        current.append(entry)
        size += len("\n".join(entry).encode("utf-8"))
        if size > limit:
            parts.append(current)
            current, size = [], 0
    if current:
        parts.append(current)
    return parts


def entry_dates(entries: list[list[str]]) -> list[str]:
    dates = []
    for entry in entries:
        match = ENTRY_HEADING_RE.match(entry[0])
        if match:
            dates.append(match.group(1) or match.group(2))
    return dates


def describe(path: Path) -> tuple[str, int, str, str]:
    """返回 (不含扩展名的文件名, 条目数, 最早日期, 最晚日期)。"""
    _, entries = split_entries(split_frontmatter(path.read_text(encoding="utf-8"))[1])
    dates = entry_dates(entries)
    return path.stem, len(entries), min(dates) if dates else "", max(dates) if dates else ""


def archive_names(count: int, today: str, existing: set[str]) -> list[str]:
    """同一天再次轮换时加 -2、-3 序号，不覆盖已有归档。"""
    sequence, suffix = 1, ""
    while True:
        stem = f"log-{today}{suffix}"
        names = [f"{stem}.md"] if count == 1 else [f"{stem}-{index}.md" for index in range(1, count + 1)]
        if not any(name in existing for name in names):
            return names
        sequence += 1
        suffix = f"-{sequence}"


def archive_text(entries: list[list[str]]) -> str:
    body = "\n".join(line for entry in entries for line in entry)
    body = rebase_links(body, WIKI_LOG.parent, WIKI_LOG_ARCHIVE_DIR)
    current = WIKI_LOG.relative_to(KNOWLEDGE_BASE_ROOT).with_suffix("").as_posix()
    note = f"> 构建日志的归档，只供查阅，不再追加；当前日志见 [[{current}|{WIKI_LOG.stem}]]。\n\n"
    return "".join(FRONTMATTER) + f"\n# Wiki Log 归档\n\n{note}{body}"


def log_text(title: str, intro: list[str], archives: list[tuple[str, int, str, str]]) -> str:
    folder = WIKI_LOG_ARCHIVE_DIR.relative_to(KNOWLEDGE_BASE_ROOT).as_posix()
    text = "".join(FRONTMATTER) + f"\n{title}\n" + "".join(f"{line}\n" for line in intro if line.strip())
    if not archives:
        return text
    text += (
        "\n> 追加式日志，新条目写在末尾。超过阈值时旧条目自动归档到 "
        f"[[{folder}|构建日志]]：\n"
    )
    for name, count, first, last in archives:
        span = f"，{first} 至 {last}" if first and last else ""
        text += f"> - [[{folder}/{name}|{name}]]（{count} 条{span}）\n"
    return text + "\n"


def write_atomic(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    temporary.write_text(text, encoding="utf-8")
    os.replace(temporary, path)


def rotate(max_bytes: int) -> dict[str, int]:
    """归档全部条目并重置当前日志。先写归档并核对内容，最后才替换 log.md。"""
    body = split_frontmatter(WIKI_LOG.read_text(encoding="utf-8"))[1]
    lines = body.split("\n")
    preamble, entries = split_entries(body)
    if not entries:
        raise RuntimeError(
            "构建日志超过阈值，但没有可归档的条目（没有 `## [日期]` 开头的标题），请人工检查"
        )
    parts = pack(entries, max_bytes)
    moved = [line for part in parts for entry in part for line in entry]
    if "\n".join(moved) != "\n".join(lines[len(preamble) :]):
        raise RuntimeError("归档内容与原日志条目不一致，已取消轮换")
    existing: set[str] = set()
    if WIKI_LOG_ARCHIVE_DIR.is_dir():
        existing = {path.name for path in WIKI_LOG_ARCHIVE_DIR.glob("log-*.md")}
    names = archive_names(len(parts), dt.date.today().isoformat(), existing)
    for name, part in zip(names, parts):
        write_atomic(WIKI_LOG_ARCHIVE_DIR / name, archive_text(part))
    title = next((line for line in preamble if line.startswith("# ")), "# Wiki Log")
    intro = [line for line in preamble if not line.startswith("# ")]
    archives = [describe(path) for path in sorted(WIKI_LOG_ARCHIVE_DIR.glob("log-*.md"))]
    write_atomic(WIKI_LOG, log_text(title, intro, archives))
    return {"rotated": 1, "archives": len(parts), "entries": len(entries)}


def main() -> int:
    parser = argparse.ArgumentParser(description="构建日志超过阈值时归档旧条目")
    parser.add_argument("--check", action="store_true", help="只检查，不写入；超限时退出码 1")
    parser.add_argument("--max-bytes", type=int, default=DEFAULT_MAX_BYTES, help=f"阈值，默认 {DEFAULT_MAX_BYTES}")
    args = parser.parse_args()
    size = len(WIKI_LOG.read_bytes()) if WIKI_LOG.is_file() else 0
    summary = {"bytes": size, "max_bytes": args.max_bytes, "rotated": 0, "archives": 0, "entries": 0}
    if size > args.max_bytes:
        if args.check:
            print(" ".join(f"{key}={value}" for key, value in summary.items()))
            print(
                f"构建日志 {size} 字节，超过阈值 {args.max_bytes}；"
                "运行 python3 knowledge-engine/tools/rotate_wiki_log.py 归档后再追加。",
                file=sys.stderr,
            )
            return 1
        try:
            summary.update(rotate(args.max_bytes))
        except RuntimeError as error:
            print(f"{error}；未改动任何文件。", file=sys.stderr)
            return 2
    print(" ".join(f"{key}={value}" for key, value in summary.items()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
