/**
 * A09 测试：admin 队列接入既有三层防线。
 *
 * 运行：node --test tools/admin/server/pipeline.test.ts
 *
 * 覆盖矩阵（对齐 A09 派工单的硬约束与 docs/admin-架构设计.md §6）：
 *   - 放行判定：私有目录默认拦截；公开候选目录显式 publish:true 放行
 *     （**判定逻辑在 policy.py，本测试只证明 admin 走到了它**）
 *   - 敏感扫描：命中即整批中止（不是跳过命中篇继续发其余）
 *   - 语法转换：未放行 wikilink 报错而非静默降级
 *   - 脱敏：ApiError.message 只含错误码与计数，不含敏感原文
 *   - 复用边界：pipeline.ts 不 import src/ 下任何模块；defense.py 只调既有函数
 *   - 退出码契约：2 = 敏感命中（与 scanner.py 的 EXIT_FINDINGS 一致）
 *
 * fixture 全部为合成数据（AGENTS.md 安全铁律 4），不含任何真实工作内容。
 */

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';

import {
	PipelineInputError,
	isBatchAbortingError,
	resolveAdapterPath,
	runBatch,
	runConvert,
	runPolicy,
	runScanner,
	runSingle,
	toPipelineItem,
	PIPELINE_TIMEOUT_MS,
	type PipelineDeps,
} from './pipeline.ts';
import type { ScanFinding, UploadTask } from '../shared/types.ts';

// ============================================================================
// 测试基建
// ============================================================================

/**
 * 站点仓库根（含 scripts/publish/ 与 tools/admin/server/defense.py）。
 *
 * 用 fileURLToPath 而不是裸 pathname：Windows 上 import.meta.url 的 pathname
 * 形如 `/C:/Fristflow_ai/...`，直接拼会得到 `C:\C:\Fristflow_ai\...`（ENOENT）。
 * fileURLToPath 会正确处理盘符与前导斜杠。
 */
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url)).replace(/[/\\]+$/, '');

/** Python 解释器；CI 与本机 PATH 上都是 python。 */
const PYTHON = 'python';

/** 合成正文：命中 rules.json 的 internal-domain / private-ipv4 规则。 */
const DIRTY_BODY = '访问 svc.internal 与 10.1.2.3 查看（合成样本，非真实内容）';

/** 合成正文：干净，且引用一个已放行目标。 */
const CLEAN_BODY = '见 [[已放行合成文章A]] 与标准链接 [外链](https://example.com/)。';

/** 合成正文：干净，但引用一个未放行目标。 */
const DANGLING_BODY = '见 [[未放行合成文章Z]]。';

let staging: string;
let incoming: string;

before(async () => {
	staging = await mkdtemp(join(tmpdir(), 'a09-staging-'));
	incoming = join(staging, 'incoming');
	await mkdir(incoming, { recursive: true });

	await writeFile(
		join(incoming, 'dirty.md'),
		`---\ntitle: 合成脏样本\n---\n${DIRTY_BODY}\n`,
		'utf8',
	);
	await writeFile(
		join(incoming, 'clean.md'),
		`---\ntitle: 合成净样本\n---\n${CLEAN_BODY}\n`,
		'utf8',
	);
	await writeFile(
		join(incoming, 'dangling.md'),
		`---\ntitle: 合成死链样本\n---\n${DANGLING_BODY}\n`,
		'utf8',
	);
});

after(async () => {
	await rm(staging, { recursive: true, force: true });
});

/** 默认 deps：指向本仓库（真实 defense.py 与真实 scripts/publish/）。 */
function makeDeps(overrides: Partial<PipelineDeps> = {}): PipelineDeps {
	return {
		repoRoot: REPO_ROOT,
		python: PYTHON,
		sourceRoot: incoming,
		...overrides,
	};
}

/** 造一个队列项（只含 pipeline 用到的字段）。 */
function makeItem(id: string, storedName: string, source?: string) {
	return source === undefined ? { id, storedName } : { id, storedName, source };
}

/** 造一个完整 UploadTask，用来验证 toPipelineItem 的适配。 */
function makeTask(id: string, storedName: string): UploadTask {
	return {
		id,
		originalName: '合成样本.md',
		storedName,
		size: 10,
		extension: 'md',
		stage: 'pending',
		percent: 0,
		error: null,
		attempts: 0,
		findings: [],
		manifest: null,
		createdAt: '2026-10-13T00:00:00.000Z',
		updatedAt: '2026-10-13T00:00:00.000Z',
	};
}

// ============================================================================
// 一、复用边界（铁律：import 复用，禁止复制重写）
// ============================================================================

describe('A09 复用边界（§6.1 铁律）', () => {
	it('adapter 指向仓库内的 defense.py，不指向别处', () => {
		const path = resolveAdapterPath(makeDeps());
		assert.match(path, /^tools\/admin\/server\/defense\.py$/);
	});

	it('adapter 可被注入替身（测试隔离用）', () => {
		const path = resolveAdapterPath(makeDeps({ adapter: '/tmp/fake-defense.py' }));
		assert.equal(path, '/tmp/fake-defense.py');
	});

	it('pipeline.ts 不 import src/ 下任何模块', async () => {
		const source = await readFile(join(REPO_ROOT, 'tools/admin/server/pipeline.ts'), 'utf8');
		// 只允许 import node: 内置模块与 ../shared/（admin 自己的契约层）。
		const importLines = source
			.split('\n')
			.filter((line) => /^\s*import\s/.test(line) || /from\s+'\.\.\//.test(line));
		for (const line of importLines) {
			assert.doesNotMatch(
				line,
				/from\s+'\.\.\/\.\.\/src\//,
				`发现跨层 import（禁止）：${line.trim()}`,
			);
		}
	});

	it('pipeline.ts 里没有重写防线逻辑的痕迹（decide/scan_text/convert_text 的实现）', async () => {
		const source = await readFile(join(REPO_ROOT, 'tools/admin/server/pipeline.ts'), 'utf8');
		// 允许在注释与文档字符串里提到这些名字（说明复用关系），
		// 不允许出现「在 TS 里实现它们」的形态：函数体 + 目录默认值表 + 正则黑名单。
		assert.doesNotMatch(source, /DEFAULT_PRIVATE_PREFIXES\s*[:=]/, 'TS 侧出现了目录默认值表');
		assert.doesNotMatch(source, /SAP知识/, 'TS 侧出现了私有目录名清单');
		assert.doesNotMatch(source, /WIKILINK_PATTERN\s*=/, 'TS 侧出现了 wikilink 正则（转换逻辑）');
	});

	it('defense.py 只 import 既有模块，且不含判定/扫描/转换逻辑', async () => {
		const source = await readFile(join(REPO_ROOT, 'tools/admin/server/defense.py'), 'utf8');
		// 复用既有模块（带 noqa 注释，故按前缀匹配）。
		assert.match(source, /^import convert\b/m);
		assert.match(source, /^import policy\b/m);
		assert.match(source, /^import scanner\b/m);
		assert.match(source, /^import sync\b/m);
		// 没有第二份实现：不出现目录默认值表的**定义**、不出现正则规则、不出现 wikilink 解析。
		// 断言形态与上面 TS 侧孪生测试一致（`\s*[:=]` 只拦赋值定义）：
		// 注释/docstring 里**提及** `policy.DEFAULT_PUBLIC_PREFIXES`（qualified 引用，
		// 说明复用来源）不是第二份实现，允许出现；`DEFAULT_PUBLIC_PREFIXES = (...)` 才是。
		assert.doesNotMatch(
			source,
			/DEFAULT_(PRIVATE|PUBLIC)_PREFIXES\s*[:=]/,
			'Python 适配层出现目录默认值表的定义',
		);
		assert.doesNotMatch(source, /re\.compile/, 'Python 适配层自己编译正则（= 复制扫描逻辑）');
		assert.doesNotMatch(source, /WIKILINK_PATTERN/, 'Python 适配层自己解析 wikilink');
	});
});

// ============================================================================
// 二、第一道：放行判定（policy.decide）
// ============================================================================

describe('A09 第一道防线：放行判定（policy.decide）', () => {
	it('私有目录默认拦截（7_项目/ 且无 publish: true）', async () => {
		const outcome = await runPolicy(makeDeps(), '7_项目/合成案例.md', {});
		assert.equal(outcome.allowed, false);
		assert.match(outcome.reason, /目录默认私有/);
	});

	it('公开候选目录 + front matter 显式 publish: true → 放行', async () => {
		const outcome = await runPolicy(makeDeps(), '10_Skill/合成笔记.md', { publish: true });
		assert.equal(outcome.allowed, true);
	});

	it('公开候选目录 + publish: false → 拒绝（front matter 显式否决）', async () => {
		const outcome = await runPolicy(makeDeps(), '10_Skill/合成笔记.md', { publish: false });
		assert.equal(outcome.allowed, false);
	});

	it('只认布尔 true：字符串 "true" 不放行（YAML 式隐式真值陷阱）', async () => {
		const outcome = await runPolicy(makeDeps(), '7_项目/合成案例.md', { publish: 'true' });
		assert.equal(outcome.allowed, false);
	});

	it('未知来源目录 → deny-by-default 拒绝', async () => {
		const outcome = await runPolicy(makeDeps(), '未登记目录/合成.md', {});
		assert.equal(outcome.allowed, false);
	});

	it('绝对路径 / 盘符 / ".." 一律拒绝（越界）', async () => {
		for (const bad of ['/etc/passwd', 'C:\\Windows\\x.md', '../外面.md']) {
			const outcome = await runPolicy(makeDeps(), bad, { publish: true });
			assert.equal(outcome.allowed, false, `应拒绝 ${bad}`);
		}
	});

	it('缺 source 时 PipelineInputError（不静默放行）', async () => {
		await assert.rejects(
			() => runPolicy(makeDeps(), '', {}),
			(error: unknown) => error instanceof PipelineInputError,
		);
	});
});

// ============================================================================
// 三、第二道：敏感扫描（scanner.scan_file）
// ============================================================================

describe('A09 第二道防线：敏感扫描（命中即整批中止）', () => {
	it('干净样本：零命中', async () => {
		const outcome = await runScanner(makeDeps(), join(incoming, 'clean.md'));
		assert.equal(outcome.count, 0);
		assert.deepEqual(outcome.findings, []);
	});

	it('脏样本：有命中，且 context 已脱敏（不含敏感原文）', async () => {
		const outcome = await runScanner(makeDeps(), join(incoming, 'dirty.md'));
		assert.ok(outcome.count >= 2, `应至少命中两条规则，实际 ${outcome.count}`);

		for (const finding of outcome.findings) {
			assert.ok(finding.ruleId.length > 0, '命中必须带规则 id');
			assert.ok(finding.line >= 1, '命中必须带行号');
			// 脱敏铁律：context 里不得出现敏感片段明文。
			assert.doesNotMatch(finding.context, /svc\.internal/, 'context 泄露了内网域名明文');
			assert.doesNotMatch(finding.context, /10\.1\.2\.3/, 'context 泄露了私有 IP 明文');
		}
	});

	it('命中即整批中止：runBatch 不再处理后续项', async () => {
		const items = [
			makeItem('i-clean', 'clean.md'),
			makeItem('i-dirty', 'dirty.md'),
			makeItem('i-clean-2', 'clean.md'),
		];
		const { aborted, results } = await runBatch(makeDeps(), items);

		assert.equal(aborted, true, '应整批中止');
		assert.equal(results.length, 3, '每项都要有结果');

		// 命中项自身 failed，并带上脱敏后的 findings。
		const dirty = results.find((r) => r.id === 'i-dirty');
		assert.ok(dirty !== undefined);
		assert.equal(dirty.stage, 'failed');
		assert.equal(dirty.error?.code, 'E_SCAN');
		assert.ok(dirty.findings.length > 0, '命中项要带规则 id/行号');

		// 后续项**不被处理**（不是「跳过命中篇继续发其余」）：
		// 它们同样 failed，且不带任何 findings（说明 scanner 根本没跑）。
		const after_ = results.find((r) => r.id === 'i-clean-2');
		assert.ok(after_ !== undefined);
		assert.equal(after_.stage, 'failed');
		assert.deepEqual(after_.findings, [], '后续项不应被扫描');
		assert.match(after_.error?.message ?? '', /本批整体中止/);

		assert.ok(isBatchAbortingError(dirty.error), 'E_SCAN 应判定为整批中止');
	});

	it('整批中止时不产出 convertedText（没有任何一项到 ready）', async () => {
		const items = [makeItem('i-dirty', 'dirty.md'), makeItem('i-clean', 'clean.md')];
		const { results } = await runBatch(
			makeDeps({ routeMap: { 已放行合成文章A: '/notes/a/' } }),
			items,
		);
		assert.ok(
			results.every((r) => r.convertedText === null),
			'中止批次不得有转换产物',
		);
		assert.ok(results.every((r) => r.stage === 'failed'));
	});
});

// ============================================================================
// 四、第三道：语法转换（convert.convert_text）
// ============================================================================

describe('A09 第三道防线：语法转换（未放行目标报错而非静默降级）', () => {
	it('已放行目标被转换为站内链接', async () => {
		const outcome = await runConvert(makeDeps(), CLEAN_BODY, { 已放行合成文章A: '/notes/a/' }, {});
		assert.equal(outcome.ok, true);
		assert.deepEqual(outcome.errors, []);
		assert.match(outcome.text, /\[\]\(\/notes\/a\/\)|已放行合成文章A\]\(\/notes\/a\/\)/);
		// 标准 Markdown 链接原样保留。
		assert.match(outcome.text, /https:\/\/example\.com\//);
	});

	it('未放行目标 → errors 非空，且原文语法被保留（不是静默变纯文字）', async () => {
		const outcome = await runConvert(makeDeps(), DANGLING_BODY, {}, {});
		assert.equal(outcome.ok, false);
		assert.ok(outcome.errors.length > 0, '必须有错误');
		assert.match(outcome.text, /\[\[未放行合成文章Z\]\]/, '未放行目标应保留原语法');
	});

	it('routeMap 为空时任何 wikilink 都是未放行', async () => {
		const outcome = await runConvert(makeDeps(), '见 [[任何合成文章]]。', {}, {});
		assert.equal(outcome.ok, false);
	});

	it('runBatch：转换失败 → 该项 failed 且带 E_CONVERT', async () => {
		const items = [makeItem('i-dangling', 'dangling.md')];
		const { aborted, results } = await runBatch(makeDeps(), items);
		assert.equal(aborted, false, '转换失败不是「整批中止」，是单项失败');
		assert.equal(results[0]?.stage, 'failed');
		assert.equal(results[0]?.error?.code, 'E_CONVERT');
	});

	it('runBatch：全绿批次到 ready 并带回转换后文本', async () => {
		const items = [makeItem('i-clean', 'clean.md')];
		const { aborted, results } = await runBatch(
			makeDeps({ routeMap: { 已放行合成文章A: '/notes/a/' } }),
			items,
		);
		assert.equal(aborted, false);
		assert.equal(results[0]?.stage, 'ready');
		assert.equal(results[0]?.error, null);
		assert.match(results[0]?.convertedText ?? '', /\/notes\/a\//);
	});
});

// ============================================================================
// 五、单文件完整三道防线（runSingle）
// ============================================================================

describe('A09 runSingle：policy → scanner → convert', () => {
	it('私有目录：在 policy 就被拦下，scanner 与 convert 都不跑', async () => {
		const result = await runSingle(
			makeDeps(),
			makeItem('i-priv', 'clean.md', '7_项目/合成案例.md'),
			{},
		);
		assert.equal(result.policy.allowed, false);
		assert.equal(result.scan, null, 'policy 拒绝后不应再扫描');
		assert.equal(result.convert, null, 'policy 拒绝后不应再转换');
		assert.equal(result.error?.code, 'E_POLICY');
	});

	it('公开候选 + 干净 + 已放行引用 → 全绿', async () => {
		const result = await runSingle(
			makeDeps({ routeMap: { 已放行合成文章A: '/notes/a/' } }),
			makeItem('i-ok', 'clean.md', '10_Skill/合成笔记.md'),
			{ publish: true },
		);
		assert.equal(result.error, null);
		assert.equal(result.convert?.ok, true);
	});

	it('公开候选但正文命中敏感规则 → E_SCAN', async () => {
		const result = await runSingle(
			makeDeps(),
			makeItem('i-dirty', 'dirty.md', '10_Skill/合成笔记.md'),
			{ publish: true },
		);
		assert.equal(result.error?.code, 'E_SCAN');
		assert.ok((result.scan?.count ?? 0) > 0);
	});

	it('source 缺省时退回 storedName → 未知来源被 deny-by-default 拦下', async () => {
		const result = await runSingle(makeDeps(), makeItem('i-nosrc', 'clean.md'));
		assert.equal(result.policy.allowed, false);
		assert.equal(result.error?.code, 'E_POLICY');
	});
});

// ============================================================================
// 六、脱敏与错误出口（§4.5 / §5 防护 7）
// ============================================================================

describe('A09 脱敏出口', () => {
	it('E_SCAN 的 message 只含计数与固定文案，不含敏感原文', async () => {
		const items = [makeItem('i-dirty', 'dirty.md')];
		const { results } = await runBatch(makeDeps(), items);
		const message = results[0]?.error?.message ?? '';
		assert.match(message, /敏感扫描命中 \d+ 处/);
		assert.doesNotMatch(message, /svc\.internal/, 'message 泄露内网域名');
		assert.doesNotMatch(message, /10\.1\.2\.3/, 'message 泄露私有 IP');
		assert.doesNotMatch(message, /C:\\/, 'message 泄露本地路径');
	});

	it('防线不可执行时收敛为脱敏 ApiError（不回显 traceback / 路径）', async () => {
		// 指向一个不存在的 adapter：进程起得来（python 在），但脚本不存在。
		const deps = makeDeps({ adapter: join(staging, 'no-such-defense.py') });
		const items = [makeItem('i-x', 'clean.md')];
		const { results } = await runBatch(deps, items);
		const message = results[0]?.error?.message ?? '';
		assert.equal(results[0]?.error?.code, 'E_CONVERT');
		assert.doesNotMatch(message, /Traceback/i);
		assert.doesNotMatch(message, /C:\\/, '不得泄露本地路径');
	});

	it('findings 的 context 不含敏感明文（脱敏在 Python 侧完成）', async () => {
		const outcome = await runScanner(makeDeps(), join(incoming, 'dirty.md'));
		for (const finding of outcome.findings as readonly ScanFinding[]) {
			assert.ok(!finding.context.includes('svc.internal'));
			assert.ok(!finding.context.includes('10.1.2.3'));
		}
	});
});

// ============================================================================
// 七、队列适配与契约常量
// ============================================================================

describe('A09 与 A07 队列的适配', () => {
	it('toPipelineItem：UploadTask → PipelineItem 无损', () => {
		const task = makeTask('t-1', 'uuid-1');
		assert.deepEqual(toPipelineItem(task), { id: 't-1', storedName: 'uuid-1' });
		assert.deepEqual(toPipelineItem(task, '10_Skill/x.md'), {
			id: 't-1',
			storedName: 'uuid-1',
			source: '10_Skill/x.md',
		});
	});

	it('超时常量是有限值（本地工具不该有「永久卡住」这一态）', () => {
		assert.ok(PIPELINE_TIMEOUT_MS > 0 && PIPELINE_TIMEOUT_MS <= 60_000);
	});
});
