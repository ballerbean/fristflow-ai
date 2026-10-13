// Node 模块加载钩子：在 Node 里加载站点 .astro 组件（A11 预览渲染用）。
//
// 做什么：
//   1. resolve：把 `.astro` 相对 import 指向真实文件；把无扩展名相对 import
//      补成 `.ts`（与 tools/admin/web/resolve-ts-hook.mjs 同语义，因为
//      ContentCard.astro 里 import 的是 '../lib/content-display'）。
//   2. load：把 .astro 源文件用 @astrojs/compiler-rs 编译成 ESM 交给 Node。
//
// 编译选项的两个关键点（astio 7.3.8）：
//   - `inlineComponentAssets: true` + `resolvePath`：跳过
//     `import { createMetadata } from "astro/runtime/server/index.js"`。
//     该入口在本版本并未导出 createMetadata，不跳过就 SyntaxError。
//   - `internal: true`：产物从 astro/runtime/server/index.js 取运行时函数。
//
// 兜底：产物里可能残留 `import "<stdin>?astro&type=style…"`（CSS 导入，
// Node 无法解析），正则剥掉。预览只要 HTML 结构；样式由 web/admin.css 的
// 令牌镜像提供，与站点同源。

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { transform } from '@astrojs/compiler-rs';

/** 编译结果缓存：同一文件只编译一次（预览会反复渲染同一组件）。 */
const compiled = new Map();

function resolveRelative(baseURL, specifier, extension) {
	const base = baseURL ? new URL('.', baseURL) : null;
	if (!base) {
		return null;
	}
	const candidate = new URL(specifier + extension, base);
	return existsSync(fileURLToPath(candidate)) ? candidate : null;
}

export async function resolve(specifier, context, nextResolve) {
	// .astro：交给本钩子的 load 编译
	if (specifier.endsWith('.astro') && (specifier.startsWith('./') || specifier.startsWith('../'))) {
		const target = resolveRelative(context.parentURL, specifier, '');
		if (target) {
			return { url: target.href, shortCircuit: true };
		}
	}
	// 无扩展名相对 import：补 .ts
	if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) {
		const target = resolveRelative(context.parentURL, specifier, '.ts');
		if (target) {
			return { url: target.href, shortCircuit: true };
		}
	}
	return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
	if (url.endsWith('.astro')) {
		const cached = compiled.get(url);
		if (cached !== undefined) {
			return { format: 'module', source: cached, shortCircuit: true };
		}
		const absolute = fileURLToPath(url);
		const source = readFileSync(absolute, 'utf8');
		const result = transform(source, {
			sourcefile: absolute,
			internal: true,
			html: true,
			// 跳过 createMetadata 导入与 style 伪 URL 导入（见文件头说明）。
			inlineComponentAssets: true,
			resolvePath: (specifier) => specifier,
		});
		const code = result.code.replace(/import\s+"<stdin>\?astro&type=style[^"]*";?/g, '');
		compiled.set(url, code);
		return { format: 'module', source: code, shortCircuit: true };
	}
	return nextLoad(url, context);
}
