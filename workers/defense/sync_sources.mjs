/**
 * 防线源码同步（M1b 的 [build] 步骤）——把 `scripts/publish/` 的既有防线源码
 * **逐字节**复制进 Worker 包目录，供 Pyodide 同进程 import。
 *
 * 为什么需要这一步（而不是让 Worker 直接 import ../../scripts/publish）
 *   Cloudflare Python Worker 的模块只从 **Worker 自己的目录树**加载：workerd 把
 *   包内 `.py` 注册成 PythonModule 并镜像进 Pyodide 的 MEMFS（/session/metadata/…），
 *   Worker 目录之外的源码既不在模块注册表里、也不在 MEMFS 里，`import` 不到。
 *   因此「同一份源码、不重写不移植」的落地形态是：**构建时复制，运行期 import 副本**。
 *
 * 为什么用 Node 而不是 Python 写这个脚本
 *   零新增依赖：wrangler 本身是 npm 包，`node` 在任何能跑 wrangler 的地方必然
 *   存在；而 `python` 不在 Windows 默认 PATH 上（本机是 C:/Python/Python313）。
 *
 * 防漂移（复制 ≠ 第二份实现）
 *   复制是**逐字节**的，且本文件只从 scripts/publish/ 单向覆盖，绝不在副本上改。
 *   `tools/admin/server/defense.test.py` 的 TestWorkerBundleParity 断言副本与源
 *   逐字节相同——漂移会被测试拦下，不会流到部署。
 *
 * 为什么只复制这四个模块
 *   policy / scanner / convert / exif 是 Workers 写路径（policy → scanner →
 *   convert → EXIF）实际 import 的四个；promote / sync 的入口函数
 *   （_scan_candidates / _resolve_source / _strip_image）全部绑文件系统，
 *   而 vault 桥按 M1b 决策保留在 Node 环回模式（见 workers/defense/wrangler.toml
 *   与 handlers.ts 的禁用说明），故不进 Worker 包。
 */

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, '..', '..');
const SOURCE_DIR = join(REPO_ROOT, 'scripts', 'publish');
const TARGET_DIR = join(HERE, 'publish');

/** 进 Worker 包的防线源码（.py 逐个列名，避免通配误收 CLI/测试文件）。 */
const PY_MODULES = ['policy.py', 'scanner.py', 'convert.py', 'exif.py'];

/** 规则集随包（scanner.load_rules() 的默认路径即包内这个文件）。 */
const RULES = 'rules.json';

const FILES = [...PY_MODULES, RULES];

let copied = 0;
let unchanged = 0;
for (const name of FILES) {
	const source = join(SOURCE_DIR, name);
	const target = join(TARGET_DIR, name);
	if (!existsSync(source)) {
		console.error(`[defense:sync] 缺少防线源码：${source}`);
		process.exit(1);
	}
	mkdirSync(TARGET_DIR, { recursive: true });
	const bytes = readFileSync(source);
	// 内容相同就**不写盘**：copyFileSync 无条件刷新 mtime，而 wrangler 的 watcher
	// 按 mtime 触发——逐字节相同也重写等于每次构建都白造一次「文件变更」。
	// 只在真有时才写，watch 侧（仅剩 scripts/publish）才不会因本步骤空转。
	if (existsSync(target) && readFileSync(target).equals(bytes)) {
		unchanged += 1;
		continue;
	}
	writeFileSync(target, bytes);
	const same = readFileSync(target).equals(bytes);
	if (!same) {
		console.error(`[defense:sync] 复制后内容不一致：${name}`);
		process.exit(1);
	}
	copied += 1;
	console.log(
		`[defense:sync] ${name} → publish/${name}（${statSync(target).size} 字节，逐字节一致）`,
	);
}
console.log(`[defense:sync] 完成：复制 ${copied} 个、未变 ${unchanged} 个（源：scripts/publish/）`);
