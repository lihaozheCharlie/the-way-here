#!/usr/bin/env python3
"""Update Obsidian YAML frontmatter properties for the vault."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Iterable

import yaml

from kb_rules import RULES
from vault_context import CONTENT_ROOT, KNOWLEDGE_BASE_ROOT, SOURCES_ROOT, WORKSPACE_ROOT, WIKI_LOG_ARCHIVE_DIR
from source_access import REFERENCE_ROOT


ROOT = KNOWLEDGE_BASE_ROOT
WIKILINK_RE = re.compile(r"\[\[([^\]#|]+)")
LOG_DATE_RE = re.compile(r"^## \[?(\d{4}-\d{2}-\d{2})\]", re.MULTILINE)


def is_log_archive(path: Path) -> bool:
    """构建日志的归档页，由 rotate_wiki_log.py 生成；和当前日志按同一类页面处理。"""
    return path.parent == WIKI_LOG_ARCHIVE_DIR


DATE_TOKEN_RE = re.compile(r"(19\d{2}|20\d{2})[.,-](\d{1,2})[.,-](\d{1,2})")

MANAGED_PREFIXES = (
    "主题/",
    "实体/",
    "故事线/",
    "阶段/",
    "索引/",
    "来源/",
    "类型/",
    "日记/",
    "wiki/",
    "时间线/",
    "决策/",
    "复盘/",
    "追踪/",
)

LIST_PROPERTIES = ("aliases", "tags", "location", "source")
MANAGED_PROPERTIES = {
    "type",
    "aliases",
    "tags",
    "status",
    "Start",
    "end",
    "location",
    "source",
}


def all_markdown_files() -> list[Path]:
    skipped = {".obsidian", ".idea"}
    return sorted(
        p
        for p in ROOT.rglob("*.md")
        if not any(part in skipped for part in p.relative_to(ROOT).parts)
        and not p.is_relative_to(REFERENCE_ROOT)
        and not p.is_symlink()
        and p.resolve().is_relative_to(ROOT)
    )


def split_frontmatter(text: str) -> tuple[list[str], str]:
    if not text.startswith("---\n"):
        return [], text
    end = text.find("\n---\n", 4)
    if end == -1:
        return [], text
    frontmatter = text[4:end].splitlines()
    body = text[end + len("\n---\n") :]
    return frontmatter, body


def parse_inline_list(raw: str) -> list[str]:
    """行内数组 `[a, b]` 读成列表；只写一个值时当作只有一个元素；空值是空列表。"""
    try:
        parsed = yaml.safe_load(raw)
    except yaml.YAMLError:
        parsed = raw
    if isinstance(parsed, list):
        return [str(item).strip() for item in parsed if str(item).strip()]
    return [raw.strip().strip("'\"")] if raw.strip() else []


def parse_frontmatter(frontmatter: list[str]) -> tuple[dict[str, object], list[str]]:
    data: dict[str, object] = {}
    kept: list[str] = []
    i = 0
    while i < len(frontmatter):
        line = frontmatter[i]
        stripped = line.strip()
        if stripped in {f"{key}:" for key in LIST_PROPERTIES}:
            key = stripped[:-1]
            values: list[str] = []
            i += 1
            while i < len(frontmatter) and frontmatter[i].startswith("  - "):
                value = frontmatter[i][4:].strip().strip("'\"")
                if value:
                    values.append(value)
                i += 1
            data[key] = values
            continue
        if ": " in line or stripped.endswith(":"):
            key, _, value = line.partition(":")
            key = key.strip()
            if key in LIST_PROPERTIES:
                data[key] = parse_inline_list(value)
                i += 1
                continue
            if key in MANAGED_PROPERTIES:
                cleaned = value.strip().strip("'\"")
                if cleaned:
                    data[key] = cleaned
                i += 1
                continue
        kept.append(line)
        i += 1
    return data, kept


def tag_from_wikilink(target: str) -> str | None:
    normalized = target.split("/")[-1]
    return RULES["link_tags"].get(normalized)


def tags_from_links(text: str) -> set[str]:
    tags: set[str] = set()
    for match in WIKILINK_RE.finditer(text):
        tag = tag_from_wikilink(match.group(1).strip())
        if tag:
            tags.add(tag)
    return tags


def tags_from_path(path: Path) -> set[str]:
    rel = path.relative_to(ROOT)
    parts = rel.parts
    tags: set[str] = set()

    if parts[0] == "原始知识库":
        tags.add("来源/原始知识库")
        if len(parts) > 1:
            folder = parts[1]
            if folder.startswith("日记"):
                tags.add("类型/日记")
                tags.add(f"日记/{folder.removeprefix('日记')}")
            elif folder == "读书笔记":
                tags.update({"类型/读书笔记", "主题/读书"})
            elif folder == "历史小记":
                tags.update({"类型/历史小记", "主题/历史"})
    elif parts[0] == "wiki":
        tags.update({"来源/wiki", "类型/wiki"})
        if is_log_archive(path):
            return tags | {"类型/日志"}
        if len(parts) == 1:
            return tags
        if len(parts) == 2:
            name = path.stem
            if name == "index":
                tags.add("类型/入口")
            elif name == "log":
                tags.add("类型/日志")
            elif name in {"维护手册", "AGENTS"}:
                tags.add("类型/维护")
        elif parts[1] == "07 人物与城市":
            tags.update({"wiki/实体", f"实体/{path.stem}"})
        elif parts[1] == "08 来源索引":
            tags.update({"wiki/索引", f"索引/{path.stem.replace('索引', '')}"})
        elif parts[1] == "10 时间线":
            tags.update({"wiki/时间线", f"时间线/{path.stem}"})
        elif parts[1] == "03 关键事件与决策":
            if path.stem == "决策索引":
                tags.update({"wiki/事件", "wiki/决策", "wiki/索引", "索引/决策"})
            elif path.stem == "关键事件与决策总览":
                tags.update({"wiki/事件", "wiki/决策", "wiki/索引", "索引/关键事件"})
            elif path.stem == "00 重要事件总览":
                tags.update({"wiki/事件", "wiki/索引", "索引/重要事件"})
            elif path.stem in RULES["event_decision_pages"]:
                tags.update(
                    {"wiki/事件", "wiki/决策", "类型/事件", "类型/决策", f"决策/{strip_event_prefix(path.stem)}"}
                )
            elif re.match(r"^\d+\s+", path.stem):
                tags.update({"wiki/事件", "类型/事件"})
            else:
                tags.update({"wiki/事件", "wiki/决策", "类型/决策", f"决策/{path.stem}"})
        elif parts[1] == "decisions":
            if path.stem == "决策索引":
                tags.update({"wiki/决策", "wiki/索引", "索引/决策"})
            else:
                tags.update({"wiki/决策", "类型/决策", f"决策/{path.stem}"})
        elif parts[1] == "reviews":
            if path.stem == "阶段复盘索引":
                tags.update({"wiki/复盘", "wiki/索引", "索引/阶段复盘"})
            else:
                tags.update({"wiki/复盘", "类型/阶段复盘", f"复盘/{path.stem}"})
        elif parts[1] == "09 思维模型":
            if path.stem == "思维模型总览":
                tags.update({"wiki/思维模型", "wiki/索引", "索引/思维模型"})
            else:
                tags.update({"wiki/思维模型", "类型/思维模型", f"思维模型/{path.stem}"})
        elif parts[1] == "11 状态追踪":
            if path.stem == "状态追踪总览":
                tags.update({"wiki/状态追踪", "wiki/索引", "索引/状态追踪"})
            else:
                tags.update({"wiki/状态追踪", "类型/状态追踪", f"追踪/{path.stem}"})
        elif parts[1] == "13 金句集锦":
            tags.update({"wiki/金句集锦", "wiki/索引", "索引/金句"})
        elif parts[1] == "00 总入口":
            tags.update({"wiki/个人操作系统", "类型/入口"})
        elif parts[1] == "01 个人主线":
            tags.update({"wiki/个人主线", f"主线/{path.stem}"})
        elif parts[1] == "02 人生阶段":
            tags.update({"wiki/人生阶段", f"人生阶段/{path.stem}"})
        elif parts[1] == "04 反复循环":
            tags.update({"wiki/反复循环", f"循环/{path.stem}"})
        elif parts[1] == "05 人物关系图谱":
            tags.update({"wiki/人物图谱", f"人物图谱/{path.stem}"})
        elif parts[1] == "06 现实系统":
            tags.update({"wiki/现实系统", f"系统/{path.stem}"})
        elif parts[1] == "99 维护规则":
            tags.update({"类型/维护", "wiki/维护"})
    elif path.name == "llm-wiki.md":
        tags.update({"类型/说明", "来源/wiki"})
    elif path.name == "欢迎.md":
        tags.add("类型/入口")
    return tags


def yaml_quote(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace('"', '\\"')
    return f'"{escaped}"'


def strip_event_prefix(name: str) -> str:
    return re.sub(r"^\d+\s+", "", name)


def basename_from_target(target: str) -> str:
    normalized = target.replace("\\", "/").rstrip("/")
    return normalized.split("/")[-1]


def normalize_raw_target(target: str) -> str | None:
    """来源链接可以按库根写（原始知识库/…），也可以按内容根写；两者都归一成库根路径。"""
    normalized = target.split("|", 1)[0].split("#", 1)[0].replace("\\", "/").strip("/")
    relative = SOURCES_ROOT.relative_to(ROOT).as_posix()
    prefixes = [relative]
    for base in (CONTENT_ROOT, WORKSPACE_ROOT):
        if SOURCES_ROOT.is_relative_to(base):
            scoped = SOURCES_ROOT.relative_to(base).as_posix()
            if scoped not in prefixes:
                prefixes.append(scoped)
    for prefix in prefixes:
        if normalized.startswith(prefix + "/"):
            value = relative + normalized[len(prefix):]
            return value[:-3] if value.lower().endswith(".md") else value
    return None


def extract_dates_from_text(text: str) -> list[str]:
    dates: list[str] = []
    for year, month, day in DATE_TOKEN_RE.findall(text):
        dates.append(f"{int(year):04d}-{int(month):02d}-{int(day):02d}")
    return dates


def extract_raw_sources(body: str) -> list[str]:
    seen: set[str] = set()
    sources: list[str] = []
    for match in WIKILINK_RE.finditer(body):
        target = match.group(1).strip()
        normalized = normalize_raw_target(target)
        if normalized and normalized not in seen:
            seen.add(normalized)
            sources.append(normalized)
    return sources


def extract_stage_range_from_body(body: str) -> tuple[str, str] | None:
    stage_ranges = RULES["stage_ranges"]
    names = [basename_from_target(match.group(1).strip()) for match in WIKILINK_RE.finditer(body)]
    for name in names:
        if name in stage_ranges:
            return stage_ranges[name]
    return None


def extract_locations(path: Path, body: str) -> list[str]:
    rel = path.relative_to(ROOT)
    if len(rel.parts) > 2 and rel.parts[:3] == ("wiki", "07 人物与城市", "生活过的城市"):
        if path.stem.endswith("总览"):
            return []
        return [strip_event_prefix(path.stem)]
    seen: set[str] = set()
    locations: list[str] = []
    for match in WIKILINK_RE.finditer(body):
        name = basename_from_target(match.group(1).strip())
        if name in RULES["city_names"] and name not in seen:
            seen.add(name)
            locations.append(name)
    return locations


def extract_aliases_from_body(body: str) -> list[str]:
    match = re.search(r"^## 别名\s*$\n([\s\S]*?)(?=^## |\Z)", body, re.MULTILINE)
    if not match:
        return []
    block = match.group(1)
    raw = " ".join(line.strip().lstrip("-").strip() for line in block.splitlines() if line.strip())
    if not raw:
        return []
    parts = re.split(r"[\/、，,]|(?:\s+-\s+)|\s{2,}", raw)
    aliases: list[str] = []
    seen: set[str] = set()
    for part in parts:
        cleaned = part.strip()
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            aliases.append(cleaned)
    return aliases


def derive_type(path: Path) -> str:
    rel = path.relative_to(ROOT)
    if rel.parts[0] != "wiki":
        return "note"
    if is_log_archive(path):
        return "log"
    if len(rel.parts) == 2:
        if path.stem == "index":
            return "index"
        if path.stem == "log":
            return "log"
        if path.stem in {"维护手册", "AGENTS"}:
            return "guide"
        return "wiki"
    section = rel.parts[1]
    if section == "03 关键事件与决策":
        if path.stem == "关键事件与决策总览":
            return "event_index"
        if path.stem == "决策索引":
            return "decision_index"
        if path.stem == "00 重要事件总览":
            return "event_index"
        if re.match(r"^\d+\s+", path.stem):
            return "event"
        return "decision"
    return {
        "07 人物与城市": "entity",
        "08 来源索引": "source_index",
        "10 时间线": "timeline",
        "03 关键事件与决策": "event",
        "decisions": "decision_index" if path.stem == "决策索引" else "decision",
        "reviews": "review_index" if path.stem == "阶段复盘索引" else "review",
        "09 思维模型": "mental_model_index" if path.stem == "思维模型总览" else "mental_model",
        "11 状态追踪": "tracking_index" if path.stem == "状态追踪总览" else "tracking_template",
        "13 金句集锦": "quote_index",
    }.get(section, "wiki")


def derive_aliases(path: Path, body: str, existing: Iterable[str]) -> list[str]:
    aliases: list[str] = []
    seen: set[str] = set()
    for alias in existing:
        if alias and alias not in seen:
            seen.add(alias)
            aliases.append(alias)
    for alias in extract_aliases_from_body(body):
        if alias not in seen:
            seen.add(alias)
            aliases.append(alias)
    stripped = strip_event_prefix(path.stem)
    if stripped != path.stem and stripped not in seen:
        aliases.insert(0, stripped)
    return aliases


def derive_status(path: Path, body: str, raw_sources: list[str]) -> str:
    rel = path.relative_to(ROOT)
    if rel.parts[0] != "wiki":
        return "active"
    if path.stem in {"index", "log", "维护手册", "AGENTS"} or is_log_archive(path):
        return "active"
    if rel.parts[0] == "wiki" and path.stem.endswith("总览"):
        return "active"
    if rel.parts[1] == "07 人物与城市" and re.search(r"\d+ 篇原始日记", body) and "未发现" in body:
        return "active"
    seed_markers = (
        "当前主要依据现有 wiki 聚合页",
        "后续遇到新的原始日记证据再补",
        "后续遇到更多材料再补细节",
        "现有材料还不足以展开",
    )
    if any(marker in body for marker in seed_markers):
        return "seed"
    if rel.parts[1] == "07 人物与城市" and not raw_sources:
        return "seed"
    return "active"


def derive_start_end(
    path: Path,
    body: str,
    raw_sources: list[str],
    existing_start: object | None = None,
    existing_end: object | None = None,
) -> tuple[str | None, str | None]:
    """有来源日期、日志日期、阶段范围或页面自己写的日期时返回它，其余留空，不回落到默认日期。"""

    def hand_written(value: object | None) -> str | None:
        if isinstance(value, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
            return value
        return None

    kept = (hand_written(existing_start), hand_written(existing_end))
    raw_dates: list[str] = []
    for source in raw_sources:
        raw_dates.extend(extract_dates_from_text(source))
    rel = path.relative_to(ROOT)
    if len(rel.parts) > 1 and rel.parts[1] == "13 金句集锦":
        date_candidates = list(raw_dates)
        date_candidates.extend(date for date in kept if date)
        if date_candidates:
            return min(date_candidates), max(date_candidates)
    if raw_dates:
        return min(raw_dates), max(raw_dates)
    if path.stem == "log" or is_log_archive(path):
        log_dates = LOG_DATE_RE.findall(body)
        if log_dates:
            return min(log_dates), max(log_dates)
    if path.stem in {"index", "维护手册", "AGENTS"}:
        return kept
    stage_range = extract_stage_range_from_body(body)
    if stage_range:
        return stage_range
    return kept


def derive_source(path: Path, body: str, raw_sources: list[str]) -> list[str]:
    rel = path.relative_to(ROOT)
    if len(rel.parts) > 1 and rel.parts[1] == "13 金句集锦":
        sources = list(raw_sources)
        if "wiki/08 来源索引/对话分析索引" in body:
            sources.append("wiki/08 来源索引/对话分析索引")
        sources.extend(f"user dialogue {date}" for date in RULES["dialogue_dates"] if date in body)
        sources.append("wiki synthesis")
        return sources
    if raw_sources:
        return raw_sources
    if path.stem == "log":
        return ["wiki/log.md"]
    if is_log_archive(path):
        return [path.relative_to(ROOT).as_posix()]
    return ["wiki synthesis"]


def render_scalar(key: str, value: object) -> list[str]:
    if value is None:
        return [f"{key}:"]
    text = str(value)
    if key in {"Start", "end"} and re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        return [f"{key}: {text}"]
    return [f"{key}: {yaml_quote(text)}"]


def render_list(key: str, values: list[str]) -> list[str]:
    if not values:
        return [f"{key}: []"]
    lines = [f"{key}:"]
    for value in values:
        lines.append(f"  - {yaml_quote(value)}")
    return lines


def render_wiki_frontmatter(extra_lines: list[str], props: dict[str, object]) -> str:
    lines: list[str] = []
    lines.extend(render_scalar("type", str(props["type"])))
    lines.extend(render_list("aliases", list(props["aliases"])))
    lines.extend(render_list("tags", list(props["tags"])))
    lines.extend(render_scalar("status", str(props["status"])))
    lines.extend(render_scalar("Start", props["Start"]))
    lines.extend(render_scalar("end", props["end"]))
    lines.extend(render_list("location", list(props["location"])))
    lines.extend(render_list("source", list(props["source"])))
    extra = [line for line in extra_lines if line.strip()]
    if extra:
        lines.append("")
        lines.extend(extra)
    return "---\n" + "\n".join(lines) + "\n---\n"


def render_raw_frontmatter(frontmatter: list[str], tags: set[str]) -> str:
    lines = list(frontmatter)
    while lines and lines[-1] == "":
        lines.pop()
    if lines and lines[-1] != "":
        lines.append("")
    lines.append("tags:")
    for tag in sorted(tags):
        lines.append(f"  - {tag}")
    return "---\n" + "\n".join(lines) + "\n---\n"


def update_file(path: Path) -> bool:
    text = path.read_text(encoding="utf-8", errors="replace")
    frontmatter, body = split_frontmatter(text)
    existing_data, kept_frontmatter = parse_frontmatter(frontmatter)
    existing_tags = set(existing_data.get("tags", []))
    custom_tags = {tag for tag in existing_tags if not tag.startswith(MANAGED_PREFIXES)}
    tags = custom_tags | tags_from_path(path)
    rel = path.relative_to(ROOT)
    if rel.parts[0] == "原始知识库":
        tags |= tags_from_links(body)
    if not tags:
        return False
    if rel.parts[0] == "wiki":
        raw_sources = extract_raw_sources(body)
        start, end = derive_start_end(path, body, raw_sources, existing_data.get("Start"), existing_data.get("end"))
        props = {
            "type": derive_type(path),
            "aliases": derive_aliases(path, body, existing_data.get("aliases", [])),
            "tags": sorted(tags),
            "status": derive_status(path, body, raw_sources),
            "Start": start,
            "end": end,
            "location": extract_locations(path, body),
            "source": derive_source(path, body, raw_sources),
        }
        new_text = render_wiki_frontmatter(kept_frontmatter, props) + body
    else:
        new_text = render_raw_frontmatter(kept_frontmatter, tags) + body
    if new_text == text:
        return False
    path.write_text(new_text, encoding="utf-8")
    return True


def main() -> None:
    changed = 0
    files = all_markdown_files()
    for path in files:
        if update_file(path):
            changed += 1
    print(f"updated={changed} scanned={len(files)}")


if __name__ == "__main__":
    main()
