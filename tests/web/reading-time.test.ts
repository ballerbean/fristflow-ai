/**
 * reading-time.ts 单测（E01 交付物 2；RED → GREEN 由 E06 落地）。
 *
 * 运行：npm run test:unit（node --test + 类型剥离，零新增 npm 依赖）
 *
 * 本文件在 E06 实现 src/lib/reading-time.ts 之前是 RED：
 * 每个用例都会走到「模块缺失 → assert.fail」。E06 落地后同一批用例转 GREEN，
 * 无需改动本文件。
 *
 * 为什么用**动态 import + 变量 specifier**，而不是顶层静态 import：
 *   1. 静态 import 一个不存在的模块，会让 node --test 在「加载/收集」阶段
 *      整体失败（ERR_MODULE_NOT_FOUND），那是「加载失败」不是「断言失败」——
 *      验收明确要求后者（每个用例各自报失败）。
 *   2. 变量 specifier（显式标注为 string）让 `astro check` 不做静态模块解析，
 *      否则 tsc 会因「找不到模块」报 TS2307，把 npm run check 弄红。
 *      E06 落地后两条理由都不再必要，但保留写法无害。
 *
 * 统计口径（E06 契约，见 .kanban/E06.md）：剔除围栏代码块 / 行内代码 /
 * 链接 URL / 图片语法后，CJK 字符数按 300 字/分钟、拉丁词数按 200 词/分钟
 * 分别累加，ceil 后取整，最少 1。
 *
 * 测试数据全合成（AGENTS.md 铁律 4）。
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

type ReadingMinutes = (markdown: string) => number;

/** 变量而非字面量 specifier：阻止 tsc 静态解析未实现模块（见文件头说明 2）。 */
const READING_TIME_MODULE: string = '../../src/lib/reading-time.ts';

async function loadReadingMinutes(): Promise<ReadingMinutes> {
	try {
		const mod = (await import(READING_TIME_MODULE)) as { readingMinutes: ReadingMinutes };
		return mod.readingMinutes;
	} catch (err) {
		assert.fail(
			`src/lib/reading-time.ts 尚未实现（E06 交付物），本用例按 RED 失败。原始错误：${
				(err as Error).message
			}`,
		);
	}
}

/** 生成 n 个拉丁词（用连字符/空格分隔的纯字母 token）。 */
function latinWords(n: number): string {
	return Array.from({ length: n }, () => 'word').join(' ');
}

describe('readingMinutes —— 空与下限', () => {
	it('空串返回 1（下限，不是 0）', async () => {
		const readingMinutes = await loadReadingMinutes();
		assert.equal(readingMinutes(''), 1);
	});

	it('纯空白返回 1', async () => {
		const readingMinutes = await loadReadingMinutes();
		assert.equal(readingMinutes('   \n\t  '), 1);
	});

	it('极短文本也至少 1', async () => {
		const readingMinutes = await loadReadingMinutes();
		assert.equal(readingMinutes('短'), 1);
	});
});

describe('readingMinutes —— 纯中文（300 字/分钟）', () => {
	it('恰好 300 个汉字 → 1 分钟', async () => {
		const readingMinutes = await loadReadingMinutes();
		assert.equal(readingMinutes('中'.repeat(300)), 1);
	});

	it('301 个汉字 → 2 分钟（向上取整）', async () => {
		const readingMinutes = await loadReadingMinutes();
		assert.equal(readingMinutes('中'.repeat(301)), 2);
	});

	it('600 个汉字 → 2 分钟', async () => {
		const readingMinutes = await loadReadingMinutes();
		assert.equal(readingMinutes('文'.repeat(600)), 2);
	});
});

describe('readingMinutes —— 纯英文（200 词/分钟）', () => {
	it('恰好 200 词 → 1 分钟', async () => {
		const readingMinutes = await loadReadingMinutes();
		assert.equal(readingMinutes(latinWords(200)), 1);
	});

	it('201 词 → 2 分钟（向上取整）', async () => {
		const readingMinutes = await loadReadingMinutes();
		assert.equal(readingMinutes(latinWords(201)), 2);
	});

	it('400 词 → 2 分钟', async () => {
		const readingMinutes = await loadReadingMinutes();
		assert.equal(readingMinutes(latinWords(400)), 2);
	});
});

describe('readingMinutes —— 中英混排（份额累加）', () => {
	it('300 汉字 + 200 词 → 1 + 1 = 2 分钟', async () => {
		const readingMinutes = await loadReadingMinutes();
		assert.equal(readingMinutes(`${'中'.repeat(300)} ${latinWords(200)}`), 2);
	});

	it('150 汉字 + 100 词 → 0.5 + 0.5 = 1 分钟', async () => {
		const readingMinutes = await loadReadingMinutes();
		assert.equal(readingMinutes(`${'中'.repeat(150)} ${latinWords(100)}`), 1);
	});
});

describe('readingMinutes —— 代码与链接不计入', () => {
	it('围栏代码块内容被剔除（只剩代码 → 1）', async () => {
		const readingMinutes = await loadReadingMinutes();
		const md = ['```js', `const x = '${'a'.repeat(4000)}';`, '```'].join('\n');
		assert.equal(readingMinutes(md), 1);
	});

	it('行内代码内容被剔除（只剩行内代码 → 1）', async () => {
		const readingMinutes = await loadReadingMinutes();
		assert.equal(readingMinutes(`\`${'a'.repeat(4000)}\``), 1);
	});

	it('图片语法被剔除（URL 中的大量词不计入 → 1）', async () => {
		const readingMinutes = await loadReadingMinutes();
		const heavyUrl = Array.from({ length: 400 }, () => 'word').join('-');
		assert.equal(readingMinutes(`![替代文字](https://example.test/${heavyUrl}.png)`), 1);
	});

	it('链接 URL 被剔除（URL 中的大量词不计入 → 1）', async () => {
		const readingMinutes = await loadReadingMinutes();
		const heavyUrl = Array.from({ length: 400 }, () => 'word').join('-');
		assert.equal(readingMinutes(`[文字](https://example.test/${heavyUrl})`), 1);
	});

	it('正文中夹带代码块时，仅正文计入', async () => {
		const readingMinutes = await loadReadingMinutes();
		const md = `${'中'.repeat(300)}\n\n\`\`\`\n${'a'.repeat(4000)}\n\`\`\`\n`;
		assert.equal(readingMinutes(md), 1);
	});
});
