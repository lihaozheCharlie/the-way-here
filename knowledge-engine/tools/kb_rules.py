"""每个知识库可选的规则文件。

共享工具里不保存任何一个人的名字、地点、阶段日期或页面名。需要这些推导的知识库，在库级配置里写
`paths.rules`，指向内容根内的一个 JSON 文件。没有声明的库照常运行，只是不做这些推导。
字段说明见同目录的 README.md。
"""

from __future__ import annotations

import json
import re
from typing import Any

from vault_context import RULES_FILE


DATE_RE = re.compile(r"\d{4}-\d{2}-\d{2}")
# 字段和它的形状：
#   list            字符串数组
#   mapping         字符串到字符串的对象
#   ranges          名字到 [起, 止] 日期的对象
#   relation_rules  [类别, 正则] 的数组，正则要带 name 分组
# diary_audit、diary_deep_audit 是嵌套对象，里面的字段用同样的形状。
SCHEMA: dict[str, Any] = {
    "link_tags": "mapping",
    "stage_ranges": "ranges",
    "city_names": "list",
    "event_decision_pages": "list",
    "dialogue_dates": "list",
    "diary_audit": {
        "city_terms": "list",
        "org_project_terms": "list",
        "lowercase_aliases": "list",
        "stop_names": "list",
    },
    "diary_deep_audit": {
        "known_people": "list",
        "known_relations": "mapping",
        "city_terms": "list",
        "org_terms": "list",
        "public_terms": "list",
        "relation_rules": "relation_rules",
        "stop": "list",
        "display_aliases": "mapping",
        "single_name_contexts": "mapping",
    },
}
EXPECTED = {
    "list": "是字符串数组",
    "mapping": "是字符串到字符串的对象",
    "ranges": "是名字到 [起, 止] 日期的对象",
    "relation_rules": "是 [类别, 正则] 的数组",
}


def _is_strings(values: object) -> bool:
    return isinstance(values, list) and all(isinstance(item, str) for item in values)


def _shape_ok(shape: str, value: object) -> bool:
    if shape == "mapping":
        return isinstance(value, dict) and _is_strings(list(value.values()))
    if shape == "ranges":
        return isinstance(value, dict) and all(
            isinstance(pair, list)
            and len(pair) == 2
            and _is_strings(pair)
            and all(DATE_RE.fullmatch(day) for day in pair)
            for pair in value.values()
        )
    if shape == "relation_rules":
        return isinstance(value, list) and all(
            isinstance(rule, list) and len(rule) == 2 and _is_strings(rule) for rule in value
        )
    return _is_strings(value)


def _compile(pattern: str, label: str) -> re.Pattern[str]:
    try:
        compiled = re.compile(pattern)
    except re.error as error:
        raise RuntimeError(f"规则文件 {RULES_FILE} 里，{label} 的正则无法编译：{error}") from error
    if "name" not in compiled.groupindex:
        raise RuntimeError(f"规则文件 {RULES_FILE} 里，{label} 的正则必须带 name 分组")
    return compiled


def _normalize(data: object, schema: dict[str, Any], path: str) -> dict[str, Any]:
    """检查每个字段的形状，补上缺省的空值；拼错的字段名直接报错，免得规则写了一半却没人发现。"""
    if not isinstance(data, dict):
        raise RuntimeError(f"规则文件 {RULES_FILE} 里，{path or '顶层'} 必须是对象")
    unknown = sorted(set(data) - set(schema))
    if unknown:
        raise RuntimeError(f"规则文件 {RULES_FILE} 里，{path or '顶层'} 有不认识的字段：{'、'.join(unknown)}")
    normalized: dict[str, Any] = {}
    for key, shape in schema.items():
        value = data.get(key)
        label = f"{path}.{key}" if path else key
        if isinstance(shape, dict):
            normalized[key] = _normalize({} if value is None else value, shape, label)
        elif value is None:
            normalized[key] = {} if shape in {"mapping", "ranges"} else []
        elif not _shape_ok(shape, value):
            raise RuntimeError(f"规则文件 {RULES_FILE} 里，{label} 必须{EXPECTED[shape]}")
        elif shape == "ranges":
            normalized[key] = {name: (pair[0], pair[1]) for name, pair in value.items()}
        elif shape == "relation_rules":
            normalized[key] = [(rule[0], _compile(rule[1], f"{label}[{index}]")) for index, rule in enumerate(value)]
        else:
            normalized[key] = value
    return normalized


def _load() -> dict[str, Any]:
    if RULES_FILE is None:
        return _normalize({}, SCHEMA, "")
    try:
        text = RULES_FILE.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as error:
        raise RuntimeError(f"读不到规则文件 {RULES_FILE}：{error}") from error
    try:
        data = json.loads(text)
    except ValueError as error:
        raise RuntimeError(f"规则文件 {RULES_FILE} 不是合法的 JSON：{error}") from error
    return _normalize(data, SCHEMA, "")


RULES: dict[str, Any] = _load()
