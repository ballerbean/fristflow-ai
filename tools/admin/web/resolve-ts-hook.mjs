// Node 加载钩子：把无扩展名的相对 import 解析为 .ts（浏览器 bundler 行为）。
// 仅供 A04 的 headless 验收脚本使用，不进生产构建。

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export async function resolve(specifier, context, nextResolve) {
	if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) {
		const base = context.parentURL ? new URL('.', context.parentURL) : null;
		if (base) {
			const candidate = new URL(specifier + '.ts', base);
			if (existsSync(fileURLToPath(candidate))) {
				// 不指定 format：让 Node 按 .ts 扩展名走类型擦除。
				return { url: candidate.href, shortCircuit: true };
			}
		}
	}
	return nextResolve(specifier, context);
}
