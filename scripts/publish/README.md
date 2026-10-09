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

## 测试

```bash
C:/Python/Python313/python.exe -m pytest scripts/publish/test_manifest.py -v
```

> 注：派工单写的是 `manifest.test.py`，但 pytest 会把带点的文件名当作包路径（`manifest.test`）而收集失败（`ModuleNotFoundError: No module named 'manifest'`）。故采用 pytest 标准命名 `test_manifest.py`，语义等价。
