#!/usr/bin/env node
// `npm run content:sync` 的跨平台启动器。
//
// 为什么需要一层 Node 包装，而不是 package.json 里直接写 `python xxx.py`
//   1. **解释器选择**：仓库固定 Python 3.13（AGENTS.md 口径：
//      C:/Python/Python313/python.exe）。Windows 上 PATH 里的 `python` 可能是
//      别的 venv（本机实测是 hermes-agent 的 3.11），版本漂移会让「本地能跑、
//      CI 能跑、但两人跑的不是一个 Python」。故 Windows 优先用固定路径，
//      不存在才退回 PATH。
//   2. **POSIX 上只有 `python3`**：GitHub Actions 的 ubuntu 镜像不提供 `python`
//      别名，写死 `python` 会 FileNotFoundError。
//   3. **数据源自动选择**：没有 D1 只读凭据时自动走合成 fixture，于是
//      `npm run content:sync` 在任何人机器上都能一把跑通（派工单：
//      「无真 D1 时走 --from-fixture 模式」），不需要记住一个 flag。
//
// 本文件不做任何解析/校验，只负责「找到解释器、决定模式、原样转发参数」。
// 业务逻辑全在 scripts/build/content_sync.py（Python 侧唯一实现）。

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SYNC_SCRIPT = join(REPO_ROOT, 'scripts', 'build', 'content_sync.py');
const DEFAULT_FIXTURE = join('tests', 'fixtures', 'migrate', 'd1-snapshot.json');

/** content_sync.py 的四个互斥数据源开关（都消耗一个值或不消耗值，见 _build_parser）。 */
const MODE_FLAGS = new Set([
	'--remote',
	'--local',
	'--sqlite',
	'--from-fixture',
	'--from-content-root',
]);

/** 是否已显式指定数据源。兼容 `--flag value` 与 `--flag=value` 两种写法。 */
function hasModeFlag(argv) {
	return argv.some((arg) => MODE_FLAGS.has(arg.split('=')[0]));
}

/**
 * 选 Python 解释器：`PYTHON` 环境变量 > Windows 固定路径 > `python3`/`python`。
 * @returns {string}
 */
function pickInterpreter() {
	if (process.env.PYTHON) {
		return process.env.PYTHON;
	}
	if (process.platform === 'win32') {
		const pinned = 'C:/Python/Python313/python.exe';
		if (existsSync(pinned)) {
			return pinned;
		}
		return 'python';
	}
	return 'python3';
}

const argv = process.argv.slice(2);
const forwarded = [...argv];
const explicitMode = hasModeFlag(argv);
const hasCredentials = Boolean(process.env.CLOUDFLARE_API_TOKEN);

if (!explicitMode && !hasCredentials) {
	forwarded.push('--from-fixture', DEFAULT_FIXTURE);
	console.error(
		'[content:sync] 未设置 CLOUDFLARE_API_TOKEN 且未指定数据源 → 使用合成 fixture' +
			'（本地开发 / PR 通道；配好只读 token 后同一命令即拉取远程 D1）。',
	);
} else if (!explicitMode) {
	console.error(
		'[content:sync] 检测到 CLOUDFLARE_API_TOKEN → 拉取远程 D1（wrangler d1 execute --remote）。',
	);
}

const result = spawnSync(pickInterpreter(), [SYNC_SCRIPT, ...forwarded], {
	stdio: 'inherit',
	cwd: REPO_ROOT,
});

if (result.error) {
	console.error(`[content:sync] 无法启动 Python：${result.error.message}`);
	console.error('[content:sync] 可用 PYTHON=<解释器路径> 指定，或安装 Python 3.13。');
	process.exit(1);
}

process.exit(result.status ?? 1);
