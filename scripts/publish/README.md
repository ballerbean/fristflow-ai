# 发布清单（publish-manifest）与加载器

> 依据：`docs/设计文档.md` 5.2 发布判定、9.1 发布安全门。
> 这是同步层（T07）的地基：T08 放行判定、T10 转换器都建立在本加载器之上。

## 铁律

1. **deny-by-default**：只有显式列入本清单、且 `reviewed: true` 的条目才允许发布。清单之外的任何文件都不发布。
2. **`reviewed: false` 不得发布**。`reviewed` 表示该条目已通过人工终审；未审核条目必须被发布脚本拦截，不得进入站点仓库。
3. 清单审查状态只是流程提示，**不构成安全性证明**——敏感扫描、schema 校验仍须独立执行。
4. 主库（`C:\Obsidian_知识库`）不得被本模块读取或复制；测试一律用合成数据。

## 格式：JSON（零依赖）

清单文件为 `publish-manifest.json`，位于站点仓库根目录。

**为什么选 JSON 而非 YAML**：YAML 无法用 Python 标准库解析，需引入 `pyyaml` 并锁定版本，给供应链增加一个依赖；本项目 Python 侧坚持「标准库优先、零依赖」。JSON 由标准库 `json` 直接解析，格式等价、可读性足够，且天然无 YAML 的隐式类型/锚点等歧义（例如 `reviewed: yes` 在 YAML 里会被解析为布尔真，容易误判）。因此采用 JSON 零依赖方案，`requirements.txt` 保持为空。

### 结构

```json
{
  "items": [
    {
      "source": "2_Wiki/概念/个人成长/示例学习笔记A.md",
      "route": "/notes/sample-note-a/",
      "type": "note",
      "reviewed": true
    }
  ]
}
```

### 字段

| 字段 | 类型 | 约束 |
|---|---|---|
| `source` | string | 主库相对路径（相对主库根，不含盘符），非空 |
| `route` | string | 站点目标路由，**必须以 `/` 开头** |
| `type` | string | 只能取 `note` / `case` / `life` / `resume` |
| `reviewed` | bool | 必须为 `true` / `false`；只有 `true` 才可发布 |

顶层必须是对象且含 `items` 数组；`items` 不能为空。

## 加载器

```python
from pathlib import Path
from scripts.publish.manifest import load_manifest, ManifestError

items = load_manifest(Path("publish-manifest.json"))
publishable = [it for it in items if it.reviewed]  # 未审核条目在此被挡下
```

- `load_manifest(path) -> list[ManifestItem]`：解析并校验，返回条目列表。
- 校验失败抛 `ManifestError`，消息含**条目序号**（从 1 开始）与原因，便于定位。
- 覆盖的错误情形：文件不存在、非法 JSON、顶层非对象、缺 `items`、空清单、条目缺字段、`type` 非法、`route` 不以 `/` 开头、`source` 为空、`reviewed` 非布尔。

## 放行判定引擎（policy.py）

> 依据：`docs/需求文档.md` 9.2 分级与默认值、9.3 三层防线之「① 同步层」；`docs/设计文档.md` 5.1 内容来源映射。

同步层的**主防线**（对应威胁 TM-001 critical）：私有内容在同步阶段就被拦下，不落盘站点目录。

`decide(source_rel_path, front_matter) -> Decision`，纯函数，不碰文件系统。

### 判定顺序（短路）

| 序 | 条件 | 结果 |
|---|---|---|
| ① | 源路径越界（绝对路径 / 盘符 / `..` 回溯 / 空） | 拒绝 |
| ② | 目录默认私有且 front matter 无 `publish: true` | 拒绝 |
| ③ | 目录默认公开候选但 front matter `publish: false` | 拒绝 |
| ④ | 其余 | 放行 |

### 目录默认值表

| 目录前缀 | 默认 | 站点板块 |
|---|---|---|
| `2_Wiki/概念/个人成长/`、`10_Skill/` | 公开候选 | `/notes` |
| `2_Wiki/概念/SAP知识/`、`2_Wiki/概念/项目运维/`、`7_项目/` | **私有** | `/work` |
| 其他（含未来新增目录） | **私有** | — |

**为什么危险区域用白名单而非黑名单**：黑名单的失效方向是「泄露」且不可撤回——新增目录、改名、大小写差异都会让私有内容静默落入公开集合；白名单（只有显式列为公开候选才可能放行）的失效方向是「漏发」，可恢复。

`publish` 仅接受布尔 `true` / `false`；字符串 `"true"`、数字 `1` 等一律不视为放行，避免 YAML 式隐式真值陷阱。

## 敏感信息扫描器（scanner.py）

> 依据：`docs/需求文档.md` 9.3 之「② 扫描层」；`docs/设计文档.md` 9.1 发布安全门。
> 规则清单与新增规则方式见 `docs/敏感词规则.md`。

放行判定之后的**第二道防线**，兜底误放行。按 `rules.json` 的正则黑名单匹配，
命中即中止同步。

- `load_rules(path) -> list[Rule]`：加载并编译规则集，失败抛 `RuleError`。
- `scan_text(text, rules=None) -> list[Finding]`：返回命中列表。
- `scan_file(path, rules=None) -> list[Finding]`：按 UTF-8 读取后扫描。
- CLI：`scanner.py <文件> ...`，有命中打印脱敏摘要并返回退出码 **2**，无命中 **0**，用法错误 **1**。

**脱敏铁律**：命中详情只输出「规则 id + 行号 + 截断上下文」，窗口内所有命中片段
替换为 `[已屏蔽]`，绝不输出整行原文或敏感值明文（日志同样不可撤回）。

**扫描不能替代人工终审**：只覆盖已配置模式，图片文字/编码变体/新客户名均可能绕过
（TM-003），发布前仍须逐篇人工复核。

## 语法转换器（convert.py）

> 依据：`docs/需求文档.md` 11.2「两个必须解决的坑」；`docs/设计文档.md` 5.4 格式转换。

同步层的**第 ② 步**：把 Obsidian 专有语法转成标准 Markdown，只转换**目标已放行**的引用。
纯字符串处理，不读文件系统；`route_map` / `image_map` 由上层构建后传入。

### 支持的语法

| 输入（Obsidian） | 输出（Markdown） | 条件 |
|---|---|---|
| `[[文章名]]` | `[文章名](/notes/xxx/)` | 文章名在 `route_map` |
| `[[文章名\|显示文字]]` | `[显示文字](/notes/xxx/)` | 同上 |
| `[[文章名#锚点]]` | `[文章名#锚点](/notes/xxx/#锚点)` | 同上；锚点 slug 化 |
| `[[文章名#锚点\|显示文字]]` | `[显示文字](/notes/xxx/#锚点)` | 同上 |
| `![[图片名.png]]` | `![](/img/图片名.png)` | 图片名在 `image_map` |
| `[text](https://…)` | 原样保留 | 标准 Markdown，本模块不触碰 |

- `route_map`：文章名 → 站点路由，**仅含已放行文章**（由 T08 判定结果构建）。
- `image_map`：图片名 → 站点路径，**仅含已放行文章所引用的图片**。
- 锚点 slug 规则：小写、空白转 `-`、去标点，保留中日韩字符与数字。

### API

```python
from convert import convert_wikilinks, convert_images, convert_text

r = convert_text(md, route_map, image_map)
if not r.ok:            # r.errors 非空 = 存在死链/未收集图片
    raise SystemExit("\n".join(r.errors))   # 发布中止，逼维护者修链
print(r.text)
```

- `convert_wikilinks(text, route_map) -> ConvertResult`
- `convert_images(text, image_map) -> ConvertResult`
- `convert_text(text, route_map, image_map) -> ConvertResult`：串联图片 → wikilink
- `ConvertResult`：`text`（转换后文本）、`errors`（可读错误元组）、`ok`（无错误）

### 未放行目标报错，而非静默降级

`[[未放行文章]]` **不会**被悄悄变成纯文字，而是记入 `errors` 并**保留原语法**，
让构建/同步失败。理由（docs/设计文档.md 5.4 推荐策略）：

- 静默降级 → 读者看到排版正常但断掉的导航，维护者收不到任何信号；
- 构建失败 → 响亮且可恢复，代价只是修一条链，阻止一次不完整的发布。

同一取向贯穿同步层：失效方向必须指向「漏发/报错」，而非「悄悄产出错误产物」。
一条坏链报错**不阻止**同篇其他已放行链接的转换，便于一次修完。

## 测试

```bash
C:/Python/Python313/python.exe -m pytest scripts/publish/test_manifest.py -v
C:/Python/Python313/python.exe -m pytest scripts/publish/test_policy.py -v
C:/Python/Python313/python.exe -m pytest scripts/publish/test_scanner.py -v
C:/Python/Python313/python.exe -m pytest scripts/publish/test_convert.py -v
```

> 注：派工单写的是 `manifest.test.py` / `policy.test.py`，但 pytest 会把带点的文件名当作包路径（`policy.test`）而收集失败（`ModuleNotFoundError: No module named 'policy'`）。故采用 pytest 标准命名 `test_manifest.py` / `test_policy.py`，语义等价。
