/**
 * audit.ts 单测（A12 交付物 1）。
 *
 * 关注两件事：
 *   1. 全操作留痕：六种操作 × 三种结果都能记录，序号连续、时间戳可用。
 *   2. **脱敏是结构性的**：事件结构封闭 + 运行期白名单校验，
 *      因此「token / 内容 / 命中片段」不仅在测试里没被记下，
 *      在类型层面就没有入口。这里用反向断言锁死这条性质。
 *
 * fixture 一律合成数据（AGENTS.md 铁律 4）。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
	AUDIT_OPERATIONS,
	AUDIT_OUTCOMES,
	AuditLog,
	AuditValidationError,
	FORBIDDEN_FIELDS,
	MAX_COUNT,
	formatEvent,
} from './audit.ts';

function memoryLog(): AuditLog {
	return new AuditLog();
}

test('六种操作 × 三种结果全部可记录，序号连续', () => {
	const audit = memoryLog();
	let expectedSeq = 0;
	for (const operation of AUDIT_OPERATIONS) {
		for (const outcome of AUDIT_OUTCOMES) {
			const event = audit.record({ operation, outcome, route: null, errorCode: null, count: null });
			expectedSeq += 1;
			assert.equal(event.seq, expectedSeq);
			assert.equal(event.operation, operation);
			assert.equal(event.outcome, outcome);
			// ISO 8601 时间戳可解析
			assert.ok(!Number.isNaN(Date.parse(event.ts)), `时间戳应可解析：${event.ts}`);
		}
	}
	assert.equal(audit.size, AUDIT_OPERATIONS.length * AUDIT_OUTCOMES.length);
});

test('各操作的 count 约定与字段默认值', () => {
	const audit = memoryLog();
	const event = audit.record({
		operation: 'publish',
		outcome: 'success',
		route: '/notes/sample-note-a/',
		errorCode: null,
		count: 3,
	});
	assert.deepEqual(event, {
		seq: 1,
		ts: event.ts,
		operation: 'publish',
		outcome: 'success',
		route: '/notes/sample-note-a/',
		errorCode: null,
		count: 3,
	});
});

test('成功登录：route 与 errorCode 均为 null', () => {
	const audit = memoryLog();
	const event = audit.record({
		operation: 'login',
		outcome: 'success',
		route: null,
		errorCode: null,
		count: null,
	});
	assert.equal(event.route, null);
	assert.equal(event.errorCode, null);
	assert.equal(event.count, null);
});

test('扫描命中只记计数，不记命中片段', () => {
	const audit = memoryLog();
	const event = audit.record({
		operation: 'scan',
		outcome: 'denied',
		route: '/work/sample-case/',
		errorCode: 'E_SCAN',
		count: 2,
	});
	assert.equal(event.errorCode, 'E_SCAN');
	assert.equal(event.count, 2);
	// 结构上不存在可容纳片段/原文的字段
	assert.deepEqual(Object.keys(event).sort(), [
		'count',
		'errorCode',
		'operation',
		'outcome',
		'route',
		'seq',
		'ts',
	]);
});

test('recent() 倒序返回，且受 memoryLimit 约束', () => {
	const audit = new AuditLog({ memoryLimit: 2 });
	audit.record({
		operation: 'login',
		outcome: 'success',
		route: null,
		errorCode: null,
		count: null,
	});
	audit.record({
		operation: 'upload',
		outcome: 'success',
		route: '/a/',
		errorCode: null,
		count: 1,
	});
	audit.record({
		operation: 'publish',
		outcome: 'success',
		route: '/b/',
		errorCode: null,
		count: 4,
	});
	const recent = audit.recent(10);
	assert.equal(recent.length, 2);
	assert.equal(recent[0]?.operation, 'publish');
	assert.equal(recent[1]?.operation, 'upload');
});

test('非法操作类型 / 非法结果一律抛错，不静默记录', () => {
	const audit = memoryLog();
	assert.throws(
		() =>
			audit.record({
				// @ts-expect-error —— 故意传枚举外的值，验证运行期拦截
				operation: 'delete-everything',
				outcome: 'success',
				route: null,
				errorCode: null,
				count: null,
			}),
		AuditValidationError,
	);
	assert.throws(
		() =>
			audit.record({
				operation: 'login',
				// @ts-expect-error —— 故意传枚举外的值，验证运行期拦截
				outcome: 'maybe',
				route: null,
				errorCode: null,
				count: null,
			}),
		AuditValidationError,
	);
	assert.equal(audit.size, 0, '非法事件不得占用序号');
});

test('白名单之外的键一律抛错（静默丢弃会让调用方误以为已记录）', () => {
	const audit = memoryLog();
	for (const field of FORBIDDEN_FIELDS) {
		assert.throws(
			() =>
				audit.record({
					operation: 'upload',
					outcome: 'success',
					route: '/notes/sample-note-a/',
					errorCode: null,
					count: 1,
					[field]: '不应被记录',
				}),
			AuditValidationError,
			`字段 ${field} 应被拒绝`,
		);
	}
	assert.equal(audit.size, 0);
});

test('路由形态非法时抛错（防止把正文/客户名当路由塞进日志）', () => {
	const audit = memoryLog();
	for (const bad of [
		'notes/sample-note/', // 缺少前导 /
		'/notes/中文 空白/', // 含空白
		'/notes/line\nbreak/', // 含控制字符
		'/notes/quote"route/', // 含引号
		`/${'x'.repeat(201)}`, // 超长
	]) {
		assert.throws(
			() =>
				audit.record({
					operation: 'upload',
					outcome: 'success',
					route: bad,
					errorCode: null,
					count: 1,
				}),
			AuditValidationError,
			`路由 ${bad.slice(0, 20)}… 应被拒绝`,
		);
	}
	assert.equal(audit.size, 0);
});

test('错误码须匹配 E_ 形态（可读原因不得进错误码字段）', () => {
	const audit = memoryLog();
	assert.throws(
		() =>
			audit.record({
				operation: 'scan',
				outcome: 'denied',
				route: '/notes/x/',
				errorCode: '敏感词命中：客户名在此',
				count: 1,
			}),
		AuditValidationError,
	);
	assert.equal(audit.size, 0);
	const ok = audit.record({
		operation: 'scan',
		outcome: 'denied',
		route: '/notes/x/',
		errorCode: 'E_SCAN',
		count: 1,
	});
	assert.equal(ok.errorCode, 'E_SCAN');
});

test('计数必须是 0..MAX_COUNT 的整数（防止把内容长度当计数）', () => {
	const audit = memoryLog();
	for (const bad of [-1, 1.5, Number.NaN, MAX_COUNT + 1]) {
		assert.throws(
			() =>
				audit.record({
					operation: 'upload',
					outcome: 'success',
					route: '/a/',
					errorCode: null,
					count: bad,
				}),
			AuditValidationError,
			`计数 ${String(bad)} 应被拒绝`,
		);
	}
	assert.equal(audit.size, 0);
	// 边界值合法
	assert.equal(
		audit.record({
			operation: 'publish',
			outcome: 'success',
			route: '/a/',
			errorCode: null,
			count: 0,
		}).count,
		0,
	);
});

test('落盘为单行 JSONL；换行/引号等控制字符不会伪造日志行', () => {
	const dir = mkdtempSync(join(tmpdir(), 'my-site-audit-'));
	try {
		const target = join(dir, 'nested', 'admin-audit.jsonl');
		const audit = new AuditLog({ path: target });
		audit.record({
			operation: 'upload',
			outcome: 'success',
			route: '/notes/sample-note-a/',
			errorCode: null,
			count: 2,
		});
		const raw = readFileSync(target, 'utf8');
		const lines = raw.split('\n').filter((line) => line.length > 0);
		assert.equal(lines.length, 1, '一次记录必须只占一行');
		const parsed: unknown = JSON.parse(lines[0] ?? '');
		assert.ok(typeof parsed === 'object' && parsed !== null);

		// 续写：序号从末行恢复，不归零
		audit.record({
			operation: 'publish',
			outcome: 'success',
			route: '/a/',
			errorCode: null,
			count: 1,
		});
		const lines2 = readFileSync(target, 'utf8')
			.split('\n')
			.filter((line) => line.length > 0);
		assert.equal(lines2.length, 2);
		assert.equal(JSON.parse(lines2[1] ?? '{}').seq, 2);
		assert.equal(audit.path, target);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('新建实例从既有日志末行恢复序号', () => {
	const dir = mkdtempSync(join(tmpdir(), 'my-site-audit-resume-'));
	try {
		const target = join(dir, 'admin-audit.jsonl');
		const first = new AuditLog({ path: target });
		first.record({
			operation: 'login',
			outcome: 'success',
			route: null,
			errorCode: null,
			count: null,
		});
		first.record({
			operation: 'upload',
			outcome: 'success',
			route: '/a/',
			errorCode: null,
			count: 1,
		});
		const second = new AuditLog({ path: target });
		const event = second.record({
			operation: 'publish',
			outcome: 'success',
			route: '/b/',
			errorCode: null,
			count: 1,
		});
		assert.equal(event.seq, 3, '跨进程续写序号应连续，便于发现缺行');
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('损坏的既有日志（末行不可解析）按 0 起，不让旧文件阻断新记录', () => {
	const dir = mkdtempSync(join(tmpdir(), 'my-site-audit-corrupt-'));
	try {
		const target = join(dir, 'admin-audit.jsonl');
		const first = new AuditLog({ path: target });
		first.record({
			operation: 'login',
			outcome: 'success',
			route: null,
			errorCode: null,
			count: null,
		});
		// 直接往文件追加一行非法 JSON，模拟日志被截断/写坏的场景
		appendFileSync(target, '{"seq": 99, 损坏\n', 'utf8');

		const resumed = new AuditLog({ path: target });
		const event = resumed.record({
			operation: 'publish',
			outcome: 'success',
			route: '/a/',
			errorCode: null,
			count: 1,
		});
		assert.equal(event.seq, 1, '末行损坏时按 0 起，绝不让旧文件阻断新记录');
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('formatEvent 只输出元数据，不含任何凭据或内容', () => {
	const audit = memoryLog();
	const event = audit.record({
		operation: 'validate',
		outcome: 'denied',
		route: '/notes/sample-note-a/',
		errorCode: 'E_MAGIC',
		count: 5,
	});
	const line = formatEvent(event);
	assert.match(line, /validate/);
	assert.match(line, /denied/);
	assert.match(line, /route=\/notes\/sample-note-a\//);
	assert.match(line, /code=E_MAGIC/);
	assert.match(line, /count=5/);
	for (const field of FORBIDDEN_FIELDS) {
		assert.ok(!line.includes(field), `摘要不应出现 ${field}`);
	}
});
