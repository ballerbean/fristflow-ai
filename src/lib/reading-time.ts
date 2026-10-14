// 阅读时长估算（F7 纯函数，供三个详情页头部复用）。
//
// 口径：先剔除「不读的内容」——围栏代码块、行内代码、链接/图片的 URL——
// 再把剩余文本拆成 CJK 字符数与拉丁词数两条独立计数，按各自速率累加：
//   CJK 约 300 字/分钟，拉丁约 200 词/分钟。
// 两者是**份额相加**而非换算成同一单位：中英混排时各占各的时间。
// 结果向上取整并设下限 1——「< 1 分钟」对读者无意义，空文也显示 1。

/** 每个 CJK 字符折算的阅读时间（分钟）。 */
const CJK_PER_MINUTE = 300;
/** 每个拉丁词折算的阅读时间（分钟）。 */
const LATIN_WORDS_PER_MINUTE = 200;

/**
 * 按「一字一读」计入的 CJK 字符：汉字（含扩展 A 与兼容区）与日文假名。
 *
 * 不含中文标点/全角符号——标点不占用阅读时间，计入会虚增时长。
 * 假名纳入是因为本站可能出现日文引文；谚文不在此列（谚文按空格分词，
 * 会落到拉丁分支，计数偏保守但不致错）。
 */
const CJK_PATTERN = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;

/**
 * 剥离不参与阅读计数的片段：围栏代码块 → 行内代码 → 图片 → 链接。
 *
 * 顺序有讲究：先去掉整块代码（其中可能含 `[](url)` 之类的假链接），
 * 再处理行内代码，最后才解析链接/图片语法，避免把代码里的括号当语法解析。
 */
function stripNonProse(markdown: string): string {
	return (
		markdown
			// 围栏代码块：``` 或 ~~~ 围起，含语言标识行与结束围栏。
			.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[^\n]*$/gm, '')
			// 行内代码：`code`（不跨行）。
			.replace(/`[^`\n]*`/g, '')
			// 图片：![alt](url) —— 整段剔除，alt 也不计入（图片说明非正文）。
			.replace(/!\[[^\]]*\]\([^)]*\)/g, '')
			// 链接：保留可读文字，只去掉 URL；[text](url) → text。
			.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
			// 引用式链接定义：[id]: https://... —— URL 与 id 都不计入。
			.replace(/^ {0,3}\[[^\]]*\]:\s*\S+.*$/gm, '')
	);
}

/**
 * 估算 Markdown 正文的阅读时长（分钟，向上取整，最少 1）。
 *
 * @param markdown 原始 Markdown 正文字符串（空串/纯空白 → 1）。
 */
export function readingMinutes(markdown: string): number {
	const prose = stripNonProse(markdown);

	const cjkCount = (prose.match(CJK_PATTERN) ?? []).length;

	// 拉丁词：先剔除 CJK 与标点，再按连续字母/数字 token 计数。
	// 用 \p{L}\p{N} 覆盖带变音符的拉丁词（如 café），而非仅 [A-Za-z]。
	const latinCount = (prose.replace(CJK_PATTERN, ' ').match(/[\p{L}\p{N}]+/gu) ?? []).length;

	const minutes = Math.ceil(cjkCount / CJK_PER_MINUTE + latinCount / LATIN_WORDS_PER_MINUTE);
	return Math.max(1, minutes);
}
