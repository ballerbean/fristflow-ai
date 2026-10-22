from __future__ import annotations

import re
from dataclasses import dataclass


@dataclass(frozen=True)
class SensitiveRule:
    rule_id: str
    label: str
    pattern: re.Pattern[str]


@dataclass(frozen=True)
class SensitiveHit:
    rule_id: str
    label: str
    line: int


RULES: tuple[SensitiveRule, ...] = (
    SensitiveRule(
        "private_ip",
        "内网 IP 地址",
        re.compile(
            r"\b(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|"
            r"172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})\b"
        ),
    ),
    SensitiveRule(
        "credential_assignment",
        "疑似账号或口令",
        re.compile(
            r"(?i)(?:password|passwd|pwd|secret|token|api[_ -]?key|密码|口令|密钥|令牌)"
            r"\s*[:=：]\s*\S+"
        ),
    ),
    SensitiveRule(
        "account_assignment",
        "疑似账号信息",
        re.compile(r"(?i)(?:账号|账户|用户名|username|account)\s*[:=：]\s*\S{2,}"),
    ),
    SensitiveRule(
        "internal_marker",
        "内部资料标记",
        re.compile(r"(?:仅限内部|内部资料|禁止外传|严禁外传|内部专用)"),
    ),
    SensitiveRule(
        "private_key",
        "私钥内容",
        re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----"),
    ),
    SensitiveRule(
        "customer_contract",
        "疑似客户或合同标识",
        re.compile(r"(?:客户名称|客户编号|合同编号|供应商编号)\s*[:：]\s*\S+"),
    ),
)


def scan_sensitive(*values: str) -> list[SensitiveHit]:
    """返回去重后的规则命中，不保留命中的敏感原文。"""
    hits: list[SensitiveHit] = []
    seen: set[tuple[str, int]] = set()
    for value in values:
        if not value:
            continue
        for line_number, line in enumerate(value.splitlines(), start=1):
            for rule in RULES:
                if rule.pattern.search(line):
                    key = (rule.rule_id, line_number)
                    if key not in seen:
                        seen.add(key)
                        hits.append(SensitiveHit(rule.rule_id, rule.label, line_number))
    return hits
