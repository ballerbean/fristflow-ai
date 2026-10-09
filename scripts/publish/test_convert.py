"""Obsidian 语法转换器测试：穷举语法矩阵与死链防线。

一律使用合成文章名、合成图片名与合成路径，禁止引用任何真实工作/主库内容
（安全铁律 4）。路由与图片映射均为虚构。

文件命名：派工单写的是 convert.test.py，但 pytest 会把带点的文件名当作包路径
（convert.test）而收集失败（ModuleNotFoundError: No module named 'convert'，
已实测）。故沿用本目录既有约定 test_convert.py（见 README.md 测试节）。
"""

from __future__ import annotations

import sys
from pathlib import Path

# 让测试能直接 import 同目录下的 convert 模块
sys.path.insert(0, str(Path(__file__).parent))

from convert import (  # noqa: E402
    ConvertResult,
    convert_images,
    convert_text,
    convert_wikilinks,
)

# ---- 合成映射（虚构文章与图片，仅用于验证转换规则）----
ROUTE_MAP = {
    "示例学习笔记A": "/notes/sample-note-a/",
    "示例技能笔记B": "/notes/sample-skill-b/",
    "示例项目案例C": "/work/sample-case-c/",
}

IMAGE_MAP = {
    "示意图.png": "/img/示意图.png",
    "流程图.svg": "/img/流程图.svg",
}


# ---------------------------------------------------------------- 普通 wikilink


def test_普通wikilink转换() -> None:
    result = convert_wikilinks("见 [[示例学习笔记A]] 一节。", ROUTE_MAP)

    assert result.text == "见 [示例学习笔记A](/notes/sample-note-a/) 一节。"
    assert result.errors == ()
    assert result.ok is True


def test_同一文本多个wikilink() -> None:
    result = convert_wikilinks("[[示例学习笔记A]] 与 [[示例技能笔记B]]", ROUTE_MAP)

    assert result.text == (
        "[示例学习笔记A](/notes/sample-note-a/) 与 [示例技能笔记B](/notes/sample-skill-b/)"
    )
    assert result.ok is True


# ------------------------------------------------------------------ 别名语法


def test_别名语法取显示文字() -> None:
    result = convert_wikilinks("见 [[示例学习笔记A|那篇笔记]]。", ROUTE_MAP)

    assert result.text == "见 [那篇笔记](/notes/sample-note-a/)。"
    assert result.ok is True


def test_别名语法显示文字含空格() -> None:
    """别名两侧空白应裁剪，显示文字内部空格保留。"""
    result = convert_wikilinks("[[示例学习笔记A| 详细 说明 ]]", ROUTE_MAP)

    assert result.text == "[详细 说明](/notes/sample-note-a/)"


# ------------------------------------------------------------------ 锚点语法


def test_锚点语法转为slug() -> None:
    result = convert_wikilinks("见 [[示例学习笔记A#背景介绍]]。", ROUTE_MAP)

    assert result.text == "见 [示例学习笔记A#背景介绍](/notes/sample-note-a/#背景介绍)。"
    assert result.ok is True


def test_锚点语法英文与空白slug化() -> None:
    result = convert_wikilinks("[[示例学习笔记A#Getting Started]]", ROUTE_MAP)

    assert result.text == "[示例学习笔记A#Getting Started](/notes/sample-note-a/#getting-started)"


def test_锚点与别名同时存在() -> None:
    """`[[目标#锚点|显示文字]]`：显示文字优先，锚点拼到路由尾。"""
    result = convert_wikilinks("[[示例项目案例C#问题复盘|复盘]]", ROUTE_MAP)

    assert result.text == "[复盘](/work/sample-case-c/#问题复盘)"


# ------------------------------------------------------- 未放行目标报错（死链防线）


def test_目标未放行时报错() -> None:
    """核心用例：未放行目标不得静默降级为纯文字，必须报错并保留原语法。"""
    result = convert_wikilinks("见 [[未放行的私有文章]]。", ROUTE_MAP)

    assert result.ok is False
    assert len(result.errors) == 1
    assert "未放行" in result.errors[0]
    assert "未放行的私有文章" in result.errors[0]
    # 关键：不做静默降级——原语法保留，链接不会无声消失
    assert result.text == "见 [[未放行的私有文章]]。"


def test_未放行目标不阻止其他链接转换() -> None:
    """一条坏链报错，但已放行的链接仍应正确转换，便于一次修完。"""
    result = convert_wikilinks("[[示例学习笔记A]] 和 [[未放行文章]]", ROUTE_MAP)

    assert "[示例学习笔记A](/notes/sample-note-a/)" in result.text
    assert "[[未放行文章]]" in result.text
    assert len(result.errors) == 1


def test_多个未放行目标各报一错() -> None:
    result = convert_wikilinks("[[未放行甲]] 和 [[未放行乙]]", ROUTE_MAP)

    assert len(result.errors) == 2
    assert any("未放行甲" in e for e in result.errors)
    assert any("未放行乙" in e for e in result.errors)


def test_空路由表全部报错() -> None:
    """deny-by-default：空映射下没有任何目标可转换。"""
    result = convert_wikilinks("[[示例学习笔记A]]", {})

    assert result.ok is False
    assert result.text == "[[示例学习笔记A]]"


# ------------------------------------------------------------------ 图片转换


def test_图片转换() -> None:
    result = convert_images("![[示意图.png]]", IMAGE_MAP)

    assert result.text == "![](/img/示意图.png)"
    assert result.errors == ()
    assert result.ok is True


def test_多张图片转换() -> None:
    result = convert_images("![[示意图.png]]\n![[流程图.svg]]", IMAGE_MAP)

    assert result.text == "![](/img/示意图.png)\n![](/img/流程图.svg)"
    assert result.ok is True


def test_图片缺失时报错() -> None:
    """图片未在映射表（未放行文章引用 / 未收集）时必须报错并保留原语法。"""
    result = convert_images("![[未收集的图片.png]]", IMAGE_MAP)

    assert result.ok is False
    assert len(result.errors) == 1
    assert "未收集的图片.png" in result.errors[0]
    assert result.text == "![[未收集的图片.png]]"


def test_图片语法不被误判为wikilink() -> None:
    """`![[...]]` 是嵌入而非链接；单独跑 wikilink 规则不应误转。"""
    result = convert_wikilinks("![[示意图.png]]", ROUTE_MAP)

    assert result.text == "![[示意图.png]]"
    # 也不应因「示意图.png 不在路由表」而报错
    assert result.errors == ()


# ------------------------------------------------------------- 外部链接与标准语法


def test_外部链接原样保留() -> None:
    """标准 Markdown 外链不属于 Obsidian 语法，本模块不触碰。"""
    text = "参考 [官方文档](https://example.com/docs) 与 [[示例学习笔记A]]。"
    result = convert_wikilinks(text, ROUTE_MAP)

    assert "[官方文档](https://example.com/docs)" in result.text
    assert result.text == "参考 [官方文档](https://example.com/docs) 与 [示例学习笔记A](/notes/sample-note-a/)。"
    assert result.ok is True


def test_标准markdown图片原样保留() -> None:
    result = convert_images("![](/img/已有路径.png)", IMAGE_MAP)

    assert result.text == "![](/img/已有路径.png)"
    assert result.ok is True


def test_纯文本无语法时不变() -> None:
    text = "这是一段没有任何链接的普通文字。"
    result = convert_text(text, ROUTE_MAP, IMAGE_MAP)

    assert result.text == text
    assert result.ok is True


# ------------------------------------------------------------------ 串联转换


def test_混合文本一次转换() -> None:
    text = (
        "# 标题\n\n"
        "正文见 [[示例学习笔记A|那篇笔记]]，配图：\n\n"
        "![[示意图.png]]\n\n"
        "另见 [[示例项目案例C#问题复盘]]，外链 [官网](https://example.com)。\n"
    )
    result = convert_text(text, ROUTE_MAP, IMAGE_MAP)

    assert result.ok is True
    assert "[那篇笔记](/notes/sample-note-a/)" in result.text
    assert "![](/img/示意图.png)" in result.text
    assert "[示例项目案例C#问题复盘](/work/sample-case-c/#问题复盘)" in result.text
    assert "[官网](https://example.com)" in result.text


def test_混合文本中图片缺失与链接未放行同时报错() -> None:
    text = "[[未放行文章]] 与 ![[未收集.png]]"
    result = convert_text(text, ROUTE_MAP, IMAGE_MAP)

    assert result.ok is False
    assert len(result.errors) == 2
    assert any("未放行文章" in e for e in result.errors)
    assert any("未收集.png" in e for e in result.errors)
    # 两者均保留原语法，不被静默吞掉
    assert "[[未放行文章]]" in result.text
    assert "![[未收集.png]]" in result.text


def test_convertresult_ok与errors一致() -> None:
    assert ConvertResult("x").ok is True
    assert ConvertResult("x", ("e",)).ok is False
