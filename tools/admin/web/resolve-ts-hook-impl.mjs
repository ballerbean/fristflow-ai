// resolve-ts-hook.mjs 的实现体（被上面那个自注册壳加载）。
// 拆成两个文件的原因：`--import` 的文件本身若既 register 又 export hooks，
// 在部分 Node 版本上会出现「注册的实例与导出的实例不是同一个」的歧义；
// 壳只负责注册、这里只负责实现，职责单一，行为在两个大版本上一致。

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * 把无扩展名的相对 import 补成 .ts。
 *
 * 只处理**相对** specifier（'.' 或 '..' 开头）：包名（如 'node:fs'、
 * 'typescript'）一律放行给默认解析器，避免把第三方包也当成 .ts 找一遍。
 * 已带扩展名的不碰——`./dom.ts`、`./x.mjs` 都按原样解析。
 */
export async function resolve(specifier, context, nextResolve) {
	if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) {
		const base = context.parentURL !== undefined ? new URL('.', context.parentURL) : null;
		if (base !== null) {
			const candidate = new URL(`${specifier}.ts`, base);
			// 不指定 format：让 Node 按 .ts 扩展名走类型擦除。
			if (existsSync(fileURLToPath(candidate))) {
				return { url: candidate.href, shortCircuit: true };
			}
		}
	}
	return nextResolve(specifier, context);
}
