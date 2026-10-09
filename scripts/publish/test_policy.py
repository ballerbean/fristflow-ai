"""放行判定引擎测试：穷举判定矩阵。

一律使用合成路径与合成 front matter，禁止引用任何真实工作/主库内容
（安全铁律 4）。目录名与真实主库一致，但文件与内容均为虚构。
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

# 让测试能直接 import 同目录下的 policy 模块
sys.path.insert(0, str(Path(__file__).parent))

from policy import (  # noqa: E402
    DEFAULT_PRIVATE_PREFIXES,
    DEFAULT_PUBLIC_PREFIXES,
    Decision,
    decide,
)

# ---- 合成路径常量（虚构文件，仅目录名与主库对齐）----
PUBLIC_GROWTH = "2_Wiki/概念/个人成长/合成学习笔记.md"
PUBLIC_SKILL = "10_Skill/合成技能笔记.md"
PRIVATE_SAP = "2_Wiki/概念/SAP知识/合成工作笔记.md"
PRIVATE_OPS = "2_Wiki/概念/项目运维/合成运维记录.md"
PRIVATE_PROJECT = "7_项目/合成项目案例.md"
UNKNOWN = "3_未分类/合成未知来源.md"


# =========================================================================
# 判定矩阵：目录默认值 × front matter 覆盖
# =========================================================================


@pytest.mark.parametrize("path", [PUBLIC_GROWTH, PUBLIC_SKILL])
def test_公开候选目录_无front_matter_放行(path: str) -> None:
    decision = decide(path)

    assert decision.allowed is True
    assert "放行" in decision.reason


@pytest.mark.parametrize("path", [PUBLIC_GROWTH, PUBLIC_SKILL])
def test_公开候选目录_publish为true_放行(path: str) -> None:
    decision = decide(path, {"publish": True})

    assert decision.allowed is True


@pytest.mark.parametrize("path", [PUBLIC_GROWTH, PUBLIC_SKILL])
def test_公开候选目录_publish为false_拒绝(path: str) -> None:
    """公开候选目录被 front matter 显式否决。"""
    decision = decide(path, {"publish": False})

    assert decision.allowed is False
    assert "否决" in decision.reason
    assert path in decision.reason


@pytest.mark.parametrize("path", [PRIVATE_SAP, PRIVATE_OPS, PRIVATE_PROJECT])
def test_私有目录_无front_matter_拒绝(path: str) -> None:
    """核心用例：工作/项目来源默认私有，无显式放行即拒绝。"""
    decision = decide(path)

    assert decision.allowed is False
    assert "默认私有" in decision.reason
    assert path in decision.reason


@pytest.mark.parametrize("path", [PRIVATE_SAP, PRIVATE_OPS, PRIVATE_PROJECT])
def test_私有目录_publish为false_拒绝(path: str) -> None:
    decision = decide(path, {"publish": False})

    assert decision.allowed is False
    assert "默认私有" in decision.reason


@pytest.mark.parametrize("path", [PRIVATE_SAP, PRIVATE_OPS, PRIVATE_PROJECT])
def test_私有目录_publish为true_放行(path: str) -> None:
    """私有目录被 front matter 显式放行（仍须人工终审与脱敏）。"""
    decision = decide(path, {"publish": True})

    assert decision.allowed is True
    assert "放行" in decision.reason
    assert "显式放行" in decision.reason


def test_未知目录_无front_matter_拒绝() -> None:
    """deny-by-default：未列入公开候选表的目录一律私有。"""
    decision = decide(UNKNOWN)

    assert decision.allowed is False
    assert "未知来源" in decision.reason


def test_未知目录_publish为true_拒绝() -> None:
    """未知目录即便显式 publish:true 也不放行——白名单之外无放行路径。"""
    decision = decide(UNKNOWN, {"publish": True})

    assert decision.allowed is False
    assert "未知来源" in decision.reason


def test_未知目录_publish为false_拒绝() -> None:
    decision = decide(UNKNOWN, {"publish": False})

    assert decision.allowed is False


# =========================================================================
# 路径越界（顺序①，优先于目录默认值）
# =========================================================================


@pytest.mark.parametrize(
    "path",
    [
        "../外部文件.md",                                  # 相对回溯
        "2_Wiki/../../etc/passwd.md",                      # 中间回溯
        "2_Wiki/概念/个人成长/../../SAP知识/合成.md",       # 用回溯伪装公开目录
        "..\\Windows\\合成.md",                            # 反斜杠回溯
    ],
)
def test_路径含上级回溯_拒绝(path: str) -> None:
    decision = decide(path)

    assert decision.allowed is False
    assert "越界" in decision.reason


@pytest.mark.parametrize(
    "path",
    [
        "C:/Obsidian_知识库/合成.md",     # 盘符 + 绝对路径
        "D:/anywhere/合成.md",
        "/etc/合成.md",                   # POSIX 绝对路径
        "/2_Wiki/概念/个人成长/合成.md",  # 绝对路径伪装成公开候选
    ],
)
def test_绝对路径_拒绝(path: str) -> None:
    decision = decide(path)

    assert decision.allowed is False
    assert "越界" in decision.reason


@pytest.mark.parametrize("path", ["", "   ", "\t"])
def test_空路径_拒绝(path: str) -> None:
    decision = decide(path)

    assert decision.allowed is False
    assert "越界" in decision.reason


def test_非字符串路径_拒绝() -> None:
    decision = decide(None)  # type: ignore[arg-type]

    assert decision.allowed is False
    assert "越界" in decision.reason


def test_越界优先于front_matter放行() -> None:
    """越界校验排在判定顺序①，publish:true 不能洗白越界路径。"""
    decision = decide("../私有目录/合成.md", {"publish": True})

    assert decision.allowed is False
    assert "越界" in decision.reason


def test_越界优先于公开候选目录() -> None:
    """绝对路径即便以公开候选目录结尾，也必须被越界规则拦下。"""
    decision = decide("/2_Wiki/概念/个人成长/合成.md", {"publish": True})

    assert decision.allowed is False
    assert "越界" in decision.reason


# =========================================================================
# front matter 缺省与边界
# =========================================================================


def test_front_matter为None与空dict等价() -> None:
    for path in (PUBLIC_GROWTH, PRIVATE_SAP, UNKNOWN):
        assert decide(path, None) == decide(path, {})


@pytest.mark.parametrize("value", ["true", 1, 0, "yes", None])
def test_publish非布尔值不触发放行(value: object) -> None:
    """字符串 "true" / 数字 1 等不得被当作显式放行——避免 YAML 式隐式真值陷阱。"""
    decision = decide(PRIVATE_SAP, {"publish": value})

    assert decision.allowed is False
    assert "默认私有" in decision.reason


def test_公开候选目录_无关front_matter键不影响判定() -> None:
    decision = decide(PUBLIC_GROWTH, {"title": "合成标题", "tags": ["合成"]})

    assert decision.allowed is True


def test_反斜杠分隔的合法相对路径可正常判定() -> None:
    """Windows 风格分隔符应被归一化，不因分隔符差异误判。"""
    assert decide("2_Wiki\\概念\\个人成长\\合成.md").allowed is True
    assert decide("2_Wiki\\概念\\SAP知识\\合成.md").allowed is False


# =========================================================================
# 模块契约与不变量
# =========================================================================


def test_decision是frozen数据类且字段可读() -> None:
    decision = decide(PUBLIC_GROWTH)

    assert isinstance(decision, Decision)
    assert isinstance(decision.allowed, bool)
    assert isinstance(decision.reason, str) and decision.reason
    with pytest.raises(Exception):
        decision.allowed = False  # type: ignore[misc]


def test_每个拒绝都给出可读reason() -> None:
    """不变量：任何拒绝都必须带非空、可读的 reason。"""
    rejected = [
        decide(PRIVATE_SAP),
        decide(UNKNOWN),
        decide("../越界.md"),
        decide(PUBLIC_GROWTH, {"publish": False}),
    ]

    for decision in rejected:
        assert decision.allowed is False
        assert decision.reason.strip()
        assert len(decision.reason) > 4


def test_目录表与需求文档9_2一致() -> None:
    assert set(DEFAULT_PUBLIC_PREFIXES) == {
        "2_Wiki/概念/个人成长/",
        "10_Skill/",
    }
    assert set(DEFAULT_PRIVATE_PREFIXES) == {
        "2_Wiki/概念/SAP知识/",
        "2_Wiki/概念/项目运维/",
        "7_项目/",
    }


def test_目录表前缀均以斜杠结尾() -> None:
    """前缀必须以 / 结尾，否则 "10_Skill2/" 会被误判为落在 "10_Skill" 内。"""
    for prefix in DEFAULT_PUBLIC_PREFIXES + DEFAULT_PRIVATE_PREFIXES:
        assert prefix.endswith("/")


def test_相似前缀不误放行() -> None:
    """deny-by-default 的边界：以公开前缀开头的不同目录不得放行。"""
    assert decide("10_Skill2/合成.md").allowed is False
    assert decide("2_Wiki/概念/个人成长2/合成.md").allowed is False
