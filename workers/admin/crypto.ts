/**
 * Workers 侧密码学原语（M1a）。
 *
 * 定位：把 tools/admin/server/auth.ts 里依赖 `node:crypto` 的两个纯函数
 * （generateToken / constantTimeEqual）换成 **Web Crypto** 版本——Workers 运行期
 * 全局提供 `crypto`（Web Crypto），不引入 node 内置模块。**判定语义零变化**：
 * 仍是「128 位随机」「常量时间判等」。
 *
 * 为什么常量时间：杜绝通过响应耗时侧信道逐字节猜令牌/CSRF token（auth.ts 同源说明）。
 */

/** 生成 `bytes` 个密码学随机字节的十六进制（小写）。默认 16 字节 = 128 位熵。 */
export function randomHex(bytes = 16): string {
	const buf = new Uint8Array(bytes);
	crypto.getRandomValues(buf);
	let out = '';
	for (const b of buf) {
		out += b.toString(16).padStart(2, '0');
	}
	return out;
}

/**
 * 常量时间判等（UTF-8 字节级）。
 *
 * 长度不同**先短路返回 false**（与 auth.ts 的 constantTimeEqual 同一取舍：
 * 合法令牌长度公开固定，长度信息不构成泄露，秘密只在内容里，内容比对是常量时间的）。
 * 用 `|=` 累积差异、全程不提前退出，使耗时只与长度相关、与「哪字节不同」无关。
 */
export function constantTimeEqual(a: string, b: string): boolean {
	const bufA = new TextEncoder().encode(a);
	const bufB = new TextEncoder().encode(b);
	if (bufA.length !== bufB.length) {
		return false;
	}
	let diff = 0;
	for (let i = 0; i < bufA.length; i += 1) {
		diff |= (bufA[i] ?? 0) ^ (bufB[i] ?? 0);
	}
	return diff === 0;
}
