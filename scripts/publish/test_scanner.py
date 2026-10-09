"""敏感信息扫描器测试：规则命中矩阵 + 脱敏 + 退出码语义。

一律使用合成文本与合成 fixture，禁止引用任何真实客户名/IP/项目号/凭据
（安全铁律 4）。fixture 位于 tests/fixtures/scanner/。
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

# 让测试能直接 import 同目录下的 scanner 模块
sys.path.insert(0, str(Path(__file__).parent))

from scanner import (  # noqa: E402
    CONTEXT_RADIUS,
    EXIT_CLEAN,
    EXIT_FINDINGS,
    REDACTION_MASK,
    Finding,
    RuleError,
    load_rules,
    main,
    scan_file,
    scan_text,
)

FIXTURES = Path(__file__).resolve().parents[2] / "tests" / "fixtures" / "scanner"
CLEAN_FIXTURE = FIXTURES / "clean.md"
DIRTY_FIXTURE = FIXTURES / "dirty.md"

# 全合成样例：每条规则至少一个命中用例。
# (规则 id, 含命中的合成文本, 期望行号)
RULE_HITS: list[tuple[str, str, int]] = [
    ("internal-domain", "部署脚本连到 dbhost.corp 与网关。", 1),
    ("internal-domain", "内网门户 host.intranet 只在办公网可达。", 1),
    ("private-ipv4", "测试环境地址是 10.20.30.40。", 1),
    ("private-ipv4", "备份节点为 192.168.100.7。", 1),
    ("private-ipv4", "办公网段 172.16.5.9 已登记。", 1),
    ("customer-placeholder", "本季度对接客户:AB-1234 的升级。", 1),
    ("customer-placeholder", "协助客户乙公司完成迁移。", 1),
    ("project-number", "主项目编号为 PRJ-2024015。", 1),
    ("project-number", "配套子项目为 项目2024088。", 1),
    ("credential-assignment", "配置：password = SuperSecret123", 1),
    ("credential-assignment", "调用凭证 api_key: sk-demo-not-real-0000", 1),
]

# 干净样例：各规则的「不应命中」文本（与命中样例一一对应，做差分）。
RULE_CLEAN: list[tuple[str, str]] = [
    ("internal-domain", "本站域名是 example.com，公开可访问。"),
    ("private-ipv4", "公网地址 8.8.8.8 用于 DNS 解析。"),
    ("customer-placeholder", "客户反馈整体满意，无需记录编号。"),
    ("project-number", "这个想法还在酝酿阶段，尚无编号。"),
    ("credential-assignment", "请勿在文中粘贴密码，也不要写 token 值。"),
]


@pytest.fixture(scope="module")
def rules():
    return load_rules()


# =========================================================================
# 规则集本身
# =========================================================================


def test_规则集可加载且字段完整(rules) -> None:
    assert rules, "规则集不能为空"
    for rule in rules:
        assert rule.id
        assert rule.pattern
        assert rule.description
        assert rule.severity in {"critical", "high", "medium", "low"}


def test_规则id唯一(rules) -> None:
    ids = [r.id for r in rules]
    assert len(ids) == len(set(ids))


def test_规则文件缺失抛RuleError(tmp_path: Path) -> None:
    with pytest.raises(RuleError):
        load_rules(tmp_path / "不存在.json")


def test_非法正则抛RuleError(tmp_path: Path) -> None:
    bad = tmp_path / "bad.json"
    bad.write_text(
        '{"rules":[{"id":"x","pattern":"(unclosed","description":"d","severity":"high"}]}',
        encoding="utf-8",
    )
    with pytest.raises(RuleError):
        load_rules(bad)


# =========================================================================
# 命中矩阵：每条规则至少一个命中用例
# =========================================================================


@pytest.mark.parametrize("rule_id, text, line", RULE_HITS)
def test_规则命中(rules, rule_id: str, text: str, line: int) -> None:
    findings = scan_text(text, rules)

    matched = [f for f in findings if f.rule_id == rule_id]
    assert matched, f"规则 {rule_id} 未命中：{text!r}"
    assert matched[0].line == line


@pytest.mark.parametrize("rule_id, text", RULE_CLEAN)
def test_干净文本不命中(rules, rule_id: str, text: str) -> None:
    findings = [f for f in scan_text(text, rules) if f.rule_id == rule_id]

    assert not findings, f"规则 {rule_id} 误报：{text!r}"


def test_完全干净文本无任何命中(rules) -> None:
    clean = "这是一段完全干净的中文说明，不含任何规则应命中的模式。"

    assert scan_text(clean, rules) == []


def test_行号按换行累计(rules) -> None:
    text = "第一行干净\n第二行干净\n第三行有 10.20.30.40"

    findings = scan_text(text, rules)

    assert findings[0].line == 3


# =========================================================================
# 脱敏：命中详情不得泄露整行原文
# =========================================================================


def test_命中上下文不含整行原文(rules) -> None:
    """命中行很长时，context 必须被截断，不能带出整行。"""
    secret = "10.20.30.40"
    padding_left = "前" * 200
    padding_right = "后" * 200
    line = f"{padding_left}{secret}{padding_right}"

    findings = scan_text(line, rules)
    finding = next(f for f in findings if f.rule_id == "private-ipv4")

    assert line not in finding.context
    assert secret not in finding.context
    # 上限：两端省略号 + 前后各 CONTEXT_RADIUS 字符 + 屏蔽占位
    assert len(finding.context) <= 2 + 2 * CONTEXT_RADIUS + len(REDACTION_MASK)


def test_命中上下文屏蔽敏感片段(rules) -> None:
    """命中的敏感片段本身必须被屏蔽，不得回显明文。"""
    findings = scan_text("测试地址 10.20.30.40 已登记。", rules)
    context = next(f for f in findings if f.rule_id == "private-ipv4").context

    assert "10.20.30.40" not in context
    assert REDACTION_MASK in context


def test_命中上下文不跨行带出相邻内容(rules) -> None:
    """命中点附近的换行应被折叠，避免带出相邻行的原文。"""
    text = "上一行的私密内容A\n地址 10.20.30.40\n下一行的私密内容B"

    findings = scan_text(text, rules)
    context = next(f for f in findings if f.rule_id == "private-ipv4").context

    assert "\n" not in context
    assert "私密内容A" not in context
    assert "私密内容B" not in context


def test_命中上下文保留必要定位信息(rules) -> None:
    """屏蔽敏感值后，仍应保留非敏感的周边文字便于定位。"""
    findings = scan_text("配置：password = SuperSecret123", rules)
    context = next(f for f in findings if f.rule_id == "credential-assignment").context

    assert "配置" in context
    assert REDACTION_MASK in context
    assert "SuperSecret123" not in context


# =========================================================================
# 文件扫描与 fixture
# =========================================================================


def test_干净fixture无命中(rules) -> None:
    assert scan_file(CLEAN_FIXTURE, rules) == []


def test_脏fixture命中多种规则(rules) -> None:
    findings = scan_file(DIRTY_FIXTURE, rules)

    hit_ids = {f.rule_id for f in findings}
    assert hit_ids == {
        "internal-domain",
        "private-ipv4",
        "customer-placeholder",
        "project-number",
        "credential-assignment",
    }


def test_脏fixture脱敏不泄露凭据明文(rules) -> None:
    findings = scan_file(DIRTY_FIXTURE, rules)
    rendered = "\n".join(f.context for f in findings)

    # 完整凭据行不得出现在任何脱敏上下文里
    assert "password = SuperSecret123" not in rendered


def test_文件不存在向上抛(rules) -> None:
    with pytest.raises(OSError):
        scan_file(FIXTURES / "不存在.md", rules)


# =========================================================================
# CLI 退出码语义
# =========================================================================


def test_cli_无参数返回1(capsys) -> None:
    assert main([]) == 1


def test_cli_干净文件返回0(capsys) -> None:
    assert main([str(CLEAN_FIXTURE)]) == EXIT_CLEAN
    assert capsys.readouterr().out == ""


def test_cli_脏文件返回2(capsys) -> None:
    assert main([str(DIRTY_FIXTURE)]) == EXIT_FINDINGS


def test_cli_输出不含完整敏感行(capsys) -> None:
    main([str(DIRTY_FIXTURE)])
    captured = capsys.readouterr()
    combined = captured.out + captured.err

    assert "password = SuperSecret123" not in combined
    assert "api_key: sk-demo-not-real-0000" not in combined
    # 命中仍应可见（规则 id + 行号），只是内容被脱敏
    assert "credential-assignment" in combined


def test_cli_多文件任一命中即非零(capsys) -> None:
    code = main([str(CLEAN_FIXTURE), str(DIRTY_FIXTURE)])

    assert code == EXIT_FINDINGS
