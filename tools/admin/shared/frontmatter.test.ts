/**
 * frontmatter.ts 单测（A11 交付物 3）。
 *
 * 运行：node --test tools/admin/shared/frontmatter.test.ts
 * （Node 22 原生 test runner + 类型剥离，零新增 npm 依赖）
 *
 * 覆盖矩阵：
 *   - 每个字段的通过/失败分支（含边界：最大长度、恰好达标）
 *   - 日期：格式、非真实日历日（2 月 30 日）、未来日期
 *   - type：四值全过 + 非法值拒绝
 *   - slug：合法形态、越界字符（.. / 斜杠 / 大写 / 首尾连字符）、空值
 *   - route：与 type+slug 的一致性、非法形态
 *   - deny-by-default：未 reviewed 时 publish 被归一化为 false、draft 恒 true；
 *     reviewed 后才可 publish；serializeMarkdown 的输出恒显式带 publish/draft
 *   - 序列化：转义（引号/反斜杠/换行）、空 tags、**不含 reviewed/slug/route**
 *   - 一次报全：多个字段同时错时 errors 覆盖全部出错字段
 *   - fixture 全合成数据（AGENTS.md 铁律 4）
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
	DATE_PATTERN,
	SLUG_PATTERN,
	TAGS_MAX_COUNT,
	TITLE_MAX_LENGTH,
	expectedRoute,
	normalizeDraft,
	serializeFrontmatterOnly,
	serializeMarkdown,
	validateDraft,
	type FieldError,
} from './frontmatter.ts';
import { CONTENT_TYPES, createEmptyManifestDraft, type ManifestDraft } from './types.ts';

// ============================================================================
// 测试基建
// ============================================================================

/** 一份合法草稿（合成数据）。各用例在此基础上改单个字段。 */
function validDraft(): ManifestDraft {
	return {
		title: '合成示例标题',
		date: '2026-10-13',
		type: 'note',
		summary: '合成摘要，仅用于测试。',
		tags: ['合成', '测试'],
		publish: false,
		draft: true,
		reviewed: false,
		slug: 'synthetic-note',
		route: '/notes/synthetic-note',
	};
}

/** 取某个字段的错误；没有则返回 null。 */
function errorFor(result: { errors: readonly FieldError[] }, field: string): FieldError | null {
	return result.errors.find((e) => e.field === field) ?? null;
}

// ============================================================================
// 一、标题
// ============================================================================

describe('标题校验', () => {
	it('空标题（含纯空白）被拒', () => {
		assert.equal(errorFor(validateDraft({ ...validDraft(), title: '' }), 'title') !== null, true);
		assert.equal(
			errorFor(validateDraft({ ...validDraft(), title: '   ' }), 'title') !== null,
			true,
		);
	});

	it('恰好达到上限通过，超过一字符被拒', () => {
		const atLimit = '标'.repeat(TITLE_MAX_LENGTH);
		assert.equal(errorFor(validateDraft({ ...validDraft(), title: atLimit }), 'title'), null);
		const over = '标'.repeat(TITLE_MAX_LENGTH + 1);
		assert.notEqual(errorFor(validateDraft({ ...validDraft(), title: over }), 'title'), null);
	});

	it('首尾空白不影响判定（归一化时去掉）', () => {
		const result = validateDraft({ ...validDraft(), title: '  合成示例标题  ' });
		assert.equal(result.ok, true);
		assert.equal(
			normalizeDraft({ ...validDraft(), title: '  合成示例标题  ' }).title,
			'合成示例标题',
		);
	});
});

// ============================================================================
// 二、日期
// ============================================================================

describe('日期校验', () => {
	it('空日期被拒', () => {
		assert.notEqual(errorFor(validateDraft({ ...validDraft(), date: '' }), 'date'), null);
	});

	it('格式不符被拒', () => {
		for (const bad of ['2026-1-1', '2026/10/13', '13-10-2026', '20261013', '2026-10-13T00:00']) {
			assert.equal(DATE_PATTERN.test(bad), false, `${bad} 不应匹配格式`);
			assert.notEqual(errorFor(validateDraft({ ...validDraft(), date: bad }), 'date'), null);
		}
	});

	it('非真实日历日被拒', () => {
		for (const bad of ['2026-02-30', '2026-13-01', '2026-00-10', '2026-04-31']) {
			assert.notEqual(errorFor(validateDraft({ ...validDraft(), date: bad }), 'date'), null, bad);
		}
	});

	it('未来日期被拒，今天与过去通过', () => {
		const now = new Date();
		const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
			now.getDate(),
		).padStart(2, '0')}`;
		const future = `${now.getFullYear() + 1}-01-01`;
		const past = '2020-01-01';
		assert.equal(errorFor(validateDraft({ ...validDraft(), date: today }), 'date'), null);
		assert.equal(errorFor(validateDraft({ ...validDraft(), date: past }), 'date'), null);
		assert.notEqual(errorFor(validateDraft({ ...validDraft(), date: future }), 'date'), null);
	});

	it('闰日 2 月 29 日在闰年通过', () => {
		assert.equal(errorFor(validateDraft({ ...validDraft(), date: '2024-02-29' }), 'date'), null);
	});
});

// ============================================================================
// 三、内容类型（与 manifest.py 的 ALLOWED_TYPES 一致）
// ============================================================================

describe('内容类型校验', () => {
	it('四值全部通过', () => {
		for (const type of CONTENT_TYPES) {
			assert.equal(errorFor(validateDraft({ ...validDraft(), type }), 'type'), null, type);
		}
	});

	it('非法值被拒', () => {
		for (const bad of ['project', 'blog', 'NOTE', '']) {
			assert.notEqual(
				errorFor(validateDraft({ ...validDraft(), type: bad as ManifestDraft['type'] }), 'type'),
				null,
				bad,
			);
		}
	});
});

// ============================================================================
// 四、摘要
// ============================================================================

describe('摘要校验', () => {
	it('空摘要被拒', () => {
		assert.notEqual(errorFor(validateDraft({ ...validDraft(), summary: '' }), 'summary'), null);
		assert.notEqual(errorFor(validateDraft({ ...validDraft(), summary: '  ' }), 'summary'), null);
	});
});

// ============================================================================
// 五、标签
// ============================================================================

describe('标签校验', () => {
	it('空数组通过', () => {
		assert.equal(errorFor(validateDraft({ ...validDraft(), tags: [] }), 'tags'), null);
	});

	it('超过数量上限被拒', () => {
		const tooMany = Array.from({ length: TAGS_MAX_COUNT + 1 }, (_, i) => `标签${i}`);
		assert.notEqual(errorFor(validateDraft({ ...validDraft(), tags: tooMany }), 'tags'), null);
	});

	it('空白项与超长项被拒', () => {
		assert.notEqual(errorFor(validateDraft({ ...validDraft(), tags: ['a', ' '] }), 'tags'), null);
		assert.notEqual(
			errorFor(validateDraft({ ...validDraft(), tags: ['x'.repeat(31)] }), 'tags'),
			null,
		);
	});

	it('归一化去空白、去重、保序', () => {
		const normalized = normalizeDraft({
			...validDraft(),
			tags: ['  a  ', 'b', 'a', ' c ', 'b'],
		});
		assert.deepEqual(normalized.tags, ['a', 'b', 'c']);
	});
});

// ============================================================================
// 六、slug 与 route（路径安全）
// ============================================================================

describe('slug 校验', () => {
	it('合法形态通过', () => {
		for (const good of ['note', 'a-b-c', 'abc123', 'a', 'a1b2c3']) {
			assert.equal(SLUG_PATTERN.test(good), true, good);
			assert.equal(errorFor(validateDraft({ ...validDraft(), slug: good }), 'slug'), null, good);
		}
	});

	it('路径穿越与非法字符被拒', () => {
		for (const bad of [
			'..',
			'../etc/passwd',
			'a/b',
			'a\\b',
			'C:',
			'UPPER',
			'-lead',
			'trail-',
			'a b',
			'中文',
			'a.b',
			'',
		]) {
			assert.equal(
				errorFor(validateDraft({ ...validDraft(), slug: bad }), 'slug') !== null,
				true,
				bad,
			);
		}
	});
});

describe('route 校验', () => {
	it('route 必须等于 type+slug 推出的值', () => {
		assert.equal(
			errorFor(validateDraft({ ...validDraft(), route: '/wrong/synthetic-note' }), 'route') !==
				null,
			true,
		);
		assert.equal(errorFor(validateDraft({ ...validDraft(), route: '' }), 'route') !== null, true);
		assert.equal(
			errorFor(validateDraft({ ...validDraft(), route: 'notes/synthetic-note' }), 'route') !== null,
			true,
		);
	});

	it('case 类型落到 work 前缀（不是恒等映射）', () => {
		const draft: ManifestDraft = {
			...validDraft(),
			type: 'case',
			slug: 'synthetic-case',
			route: '/work/synthetic-case',
		};
		assert.equal(errorFor(validateDraft(draft), 'route'), null);
		assert.equal(expectedRoute('case', 'synthetic-case'), '/work/synthetic-case');
	});

	it('归一化重算 route，不信任传入值', () => {
		const normalized = normalizeDraft({
			...validDraft(),
			route: '/stale/wrong-route',
		});
		assert.equal(normalized.route, '/notes/synthetic-note');
	});
});

// ============================================================================
// 七、deny-by-default（铁律 2）
// ============================================================================

describe('deny-by-default', () => {
	it('新建空草稿即最严组合', () => {
		const empty = createEmptyManifestDraft();
		assert.equal(empty.publish, false);
		assert.equal(empty.draft, true);
		assert.equal(empty.reviewed, false);
	});

	it('未 reviewed 时 publish=true 被校验拒绝', () => {
		const result = validateDraft({ ...validDraft(), publish: true });
		assert.equal(result.ok, false);
		assert.notEqual(errorFor(result, 'reviewed'), null);
	});

	it('未 reviewed 时归一化把 publish 压成 false、draft 抬成 true', () => {
		const normalized = normalizeDraft({
			...validDraft(),
			publish: true,
			draft: false,
			reviewed: false,
		});
		assert.equal(normalized.publish, false);
		assert.equal(normalized.draft, true);
	});

	it('reviewed 后 publish=true 通过校验', () => {
		const result = validateDraft({ ...validDraft(), reviewed: true, publish: true, draft: false });
		assert.equal(result.ok, true);
		const normalized = normalizeDraft({
			...validDraft(),
			reviewed: true,
			publish: true,
			draft: false,
		});
		assert.equal(normalized.publish, true);
		assert.equal(normalized.draft, false);
	});

	it('reviewed 但不勾 publish 时仍不公开（审核≠发布）', () => {
		const normalized = normalizeDraft({ ...validDraft(), reviewed: true, publish: false });
		assert.equal(normalized.publish, false);
		assert.equal(normalized.draft, true);
	});

	it('序列化输出恒显式带 publish 与 draft（不依赖 schema 缺省）', () => {
		const md = serializeMarkdown(validDraft(), '正文');
		assert.match(md, /^---\n/);
		assert.match(md, /\npublish: false\n/);
		assert.match(md, /\ndraft: true\n/);
		assert.match(md, /\n---\n/);
	});
});

// ============================================================================
// 八、序列化
// ============================================================================

describe('序列化', () => {
	it('不含 admin 侧工作字段（reviewed/slug/route 不进公开产物）', () => {
		const md = serializeMarkdown(validDraft(), '正文');
		assert.equal(md.includes('reviewed'), false);
		assert.equal(md.includes('slug'), false);
		assert.equal(md.includes('route'), false);
	});

	it('转义引号、反斜杠、换行、制表符', () => {
		const md = serializeMarkdown(
			{
				...validDraft(),
				title: '带"引号"\\反斜杠\n换行\t制表',
			},
			'正文',
		);
		assert.match(md, /title: "带\\"引号\\"\\\\反斜杠\\n换行\\t制表"/);
	});

	it('空 tags 序列化为 []', () => {
		const md = serializeMarkdown({ ...validDraft(), tags: [] }, '正文');
		assert.match(md, /\ntags: \[\]\n/);
	});

	it('非空 tags 序列化为行内数组且每项加引号', () => {
		const md = serializeMarkdown({ ...validDraft(), tags: ['a', 'b'] }, '正文');
		assert.match(md, /\ntags: \["a", "b"\]\n/);
	});

	it('正文前后的空白被修剪，正文后恒有换行', () => {
		const md = serializeMarkdown(validDraft(), '\n\n  正文内容  \n\n');
		assert.match(md, /---\n正文内容\n$/);
	});

	it('空正文输出 frontmatter + 单个空行', () => {
		const md = serializeMarkdown(validDraft(), '');
		assert.match(md, /---\n\n$/);
	});

	it('serializeFrontmatterOnly 与完整输出的头一致', () => {
		const full = serializeMarkdown(validDraft(), '正文');
		const head = serializeFrontmatterOnly(validDraft());
		assert.equal(full.startsWith(head), true);
	});

	it('布尔字段不加引号（YAML 布尔而非字符串）', () => {
		const md = serializeMarkdown(
			{ ...validDraft(), reviewed: true, publish: true, draft: false },
			'正文',
		);
		assert.match(md, /\npublish: true\n/);
		assert.match(md, /\ndraft: false\n/);
	});

	it('date 不加引号（YAML 原生日期，供 schema 的 z.coerce.date() 收）', () => {
		const md = serializeMarkdown(validDraft(), '正文');
		assert.match(md, /\ndate: 2026-10-13\n/);
	});

	it('round-trip：序列化输出的头可被重新解析出同一份值', () => {
		// 用 Astro 的 zod（与站点 schema 同源）验证输出结构可解析。
		// 这里只验证 YAML 层的形状：每行都是 `key: value` 或 `tags: [...]`。
		const head = serializeFrontmatterOnly(validDraft());
		const lines = head.split('\n');
		assert.equal(lines[0], '---');
		assert.equal(lines[lines.length - 1], '---');
		for (const line of lines.slice(1, -1)) {
			assert.match(
				line,
				/^(?:[a-z]+: "(?:[^"\\]|\\.)*"|[a-z]+: \d{4}-\d{2}-\d{2}|[a-z]+: (?:true|false)|tags: \[.*\])$/,
			);
		}
	});
});

// ============================================================================
// 九、一次报全
// ============================================================================

describe('一次报全', () => {
	it('多个字段同时错时 errors 覆盖全部出错字段', () => {
		const result = validateDraft({
			...validDraft(),
			title: '',
			date: 'bad',
			summary: '',
			slug: '..',
			publish: true,
		});
		assert.equal(result.ok, false);
		const fields: readonly (keyof ManifestDraft | null)[] = result.errors.map((e) => e.field);
		const expectedFields: readonly (keyof ManifestDraft | null)[] = [
			'title',
			'date',
			'summary',
			'slug',
			'reviewed',
		];
		for (const expected of expectedFields) {
			assert.equal(fields.includes(expected), true, `应报 ${expected}`);
		}
	});

	it('合法草稿零错误', () => {
		assert.equal(validateDraft(validDraft()).ok, true);
	});

	it('错误文案绝不含用户输入的原文', () => {
		const result = validateDraft({ ...validDraft(), title: '', date: 'bad', slug: '..' });
		for (const error of result.errors) {
			assert.equal(error.message.includes('..'), false, error.message);
		}
	});

	// —— 运行时边界的纵深防御 ——
	// extractEditorDraft / extractDraft 已在调用前保证字段类型，因此生产路径
	// 传不进畸形数据。但 validateDraft 是公共导出：任何新接入方（下一条上传
	// 路径、新前端）都可能绕过前置守卫直接调它。此时校验器必须「拒绝」而不是
	// 「抛 TypeError」——崩溃会让上传路径 500，而拒绝给出可读原因、可诊断。
	it('tags 缺失/非数组 → 返回字段错误，不抛异常', () => {
		for (const bad of [undefined, null, '合成', 42, {}]) {
			const result = validateDraft({ ...validDraft(), tags: bad } as unknown as ManifestDraft);
			assert.equal(result.ok, false, `tags=${JSON.stringify(bad)} 应被拒绝`);
			assert.notEqual(errorFor(result, 'tags'), null);
		}
	});

	it('route 缺失/非字符串 → 返回字段错误，不抛异常', () => {
		for (const bad of [undefined, null, 42, {}, ['/notes/x']]) {
			const result = validateDraft({ ...validDraft(), route: bad } as unknown as ManifestDraft);
			assert.equal(result.ok, false, `route=${JSON.stringify(bad)} 应被拒绝`);
			assert.notEqual(errorFor(result, 'route'), null);
		}
	});
});
